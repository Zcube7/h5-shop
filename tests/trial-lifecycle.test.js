import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { startServer } from '../server/index.mjs'
import { startTrial } from '../server/trial.mjs'

// 控制页和接口不依赖打包后的前端。此处只替代启动时对静态入口的存在性检查。
vi.mock('node:fs', async (original) => {
  const fs = await original()
  return { ...fs, existsSync: (path) => /[/\\]dist-local[/\\]admin\.html$/.test(path) || fs.existsSync(path) }
})
vi.mock('node:child_process', async (original) => ({
  ...await original(),
  spawn: vi.fn(() => { throw new Error('测试禁止启动外部进程') }),
}))

const temp = realpathSync(tmpdir())
const address = 'https://sample.trycloudflare.com'
let dir, shop, trial, options, connections, logs

beforeEach(async () => {
  logs = vi.spyOn(console, 'log').mockImplementation(() => {})
  dir = mkdtempSync(join(temp, 'h5shop-round-'))
  const sourceRoot = join(dir, 'source')
  shop = await startServer({ root: sourceRoot, port: 0, autoBackup: false })
  connections = []
  options = {
    boosters: 'player_a=测试甲,player_b=测试乙',
    sourceRoot, root: join(dir, 'trial'), port: 0,
    connect(port, onReady, onExit) {
      const disconnect = vi.fn()
      connections.push({ port, disconnect, onExit })
      onReady(address)
      return disconnect
    },
  }
})

afterEach(async () => {
  try {
    await trial?.close()
    await shop?.close()
    expect(spawn).not.toHaveBeenCalled()
  } finally {
    vi.useRealTimers()
    vi.restoreAllMocks()
    trial = shop = null
    if (dir && dirname(realpathSync(dir)) === temp && /^h5shop-round-[a-zA-Z0-9]{6}$/.test(basename(dir))) {
      rmSync(dir, { recursive: true, maxRetries: 3 })
    }
  }
})

// 4197 店铺和内测店都使用临时库、回环随机端口。替身提供的域名只用于核对面板文案。
async function request(app, path, body, cookie) {
  const { origin } = app
  if (!/^http:\/\/127\.0\.0\.1:\d+$/.test(origin)) throw new Error('测试只允许访问本机回环地址')
  const headers = cookie ? { Cookie: cookie } : {}
  const init = { headers, redirect: 'manual' }
  if (body !== undefined) {
    headers.Origin = origin
    init.method = 'POST'
    if (body instanceof URLSearchParams) init.body = body
    else {
      headers['Content-Type'] = 'application/json'
      init.body = JSON.stringify(body)
    }
  }
  const res = await fetch(origin + path, init)
  const text = await res.text()
  return {
    status: res.status, location: res.headers.get('location'), text,
    cookie: res.headers.get('set-cookie')?.split(';')[0],
    data: res.headers.get('content-type')?.includes('application/json') ? JSON.parse(text).data : null,
  }
}

async function launch() {
  shop.db.save('staff', ['测试甲', '测试乙'].map((name, i) => ({
    id: 'b' + i, name, username: 'local_' + i, role: 'booster', status: 'active',
    games: ['df-secret'], online: false, maxActive: 2, profile: { rank: 'PRO' },
  })))
  trial = await startTrial(options)
  expect(trial.url).toBe(trial.origin + '/_trial')
  expect(connections).toHaveLength(1)
  const port = String(connections[0].port)
  expect(port).not.toBe(new URL(trial.origin).port)
  expect(port).not.toBe(new URL(shop.origin).port)
}

async function panel() {
  const { status, text } = await request(trial, '/_trial')
  expect(status).toBe(200)
  const nonce = text.match(/name="nonce" value="([^"]+)"/)?.[1]
  expect(nonce).toBeTruthy()
  const invite = text.match(/<textarea\b[^>]*>([\s\S]*?)<\/textarea>/)?.[1] || ''
  const code = invite.match(/访问码\s+(\S+)/)?.[1]
  const passwords = new Map([...text.matchAll(/<code>(\w+)<\/code>\s*<span>临时密码<\/span><code>([^<]+)<\/code>/g)]
    .map(([, username, password]) => [username, password]))
  return { nonce, invite, code, passwords, text }
}

const action = (name, nonce) => request(trial, '/_trial/' + name, new URLSearchParams({ nonce }))
const buyer = username => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}

it('默认不设截止时间，经过原先的 24 小时后邀请仍可用，店主仍可手动停止', async () => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  await launch()
  const first = await panel()
  expect(first.invite).toContain('不设截止时间')
  expect(first.text).not.toMatch(/\d{4}[-年/]\d{1,2}[-月/]\d{1,2}/)
  vi.advanceTimersByTime(24 * 60 * 60 * 1000 + 1)
  expect(connections[0].disconnect).not.toHaveBeenCalled()
  expect((await panel()).invite).toBe(first.invite)
  expect((await action('stop', first.nonce)).status).toBe(303)
  expect(connections[0].disconnect).toHaveBeenCalledOnce()
  expect((await panel()).invite).toBe('')
}, 30_000)

it('非法限时时长在建库和启动隧道前就被拒绝', async () => {
  for (const lifetime of [-1, 0, 1.5, 2_147_483_648, NaN, Infinity, '60000']) {
    await expect(startTrial({ ...options, lifetime })).rejects.toThrow(/内测时长/)
  }
  expect(existsSync(options.root)).toBe(false)
  expect(connections).toHaveLength(0)
})

it('显式限时后按北京时间显示截止时间，到期断开，重开使用新的计时和访问码', async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 15, 0, 0), toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  options.lifetime = 60_000
  await launch()
  const first = await panel()
  expect(first.invite).toContain('2026-12-15 08:01:00')
  expect(first.invite).toContain('北京时间')
  expect(first.invite).not.toContain('不设截止时间')
  vi.advanceTimersByTime(options.lifetime - 1)
  expect(connections[0].disconnect).not.toHaveBeenCalled()
  vi.advanceTimersByTime(1)
  expect(connections[0].disconnect).toHaveBeenCalledOnce()
  const expired = await panel()
  expect(expired.invite).toBe('')
  expect(expired.text).toContain('action="/_trial/start"')
  expect((await action('start', expired.nonce)).status).toBe(303)
  const next = await panel()
  expect(next.invite).toContain('2026-12-15 08:02:00')
  expect(next.code).not.toBe(first.code)
  expect(connections[1].disconnect).not.toHaveBeenCalled()
}, 30_000)

it('控制台核对 nonce，停止后可重新开启，旧连接的退出事件不影响新一轮', async () => {
  await launch()
  const first = await panel()
  expect(first.invite).toContain(address + '/admin.html')
  expect(first.code).toBeTruthy()
  expect(first.invite).not.toContain(first.nonce)
  expect(first.invite).not.toContain(trial.origin)
  for (const password of first.passwords.values()) expect(first.invite).not.toContain(password)
  expect(first.text).toContain('action="/_trial/stop"')
  expect((await action('stop', 'wrong')).status).toBe(403)
  expect((await action('start', first.nonce)).status).toBe(409)
  expect(connections[0].disconnect).not.toHaveBeenCalled()

  expect(await action('stop', first.nonce)).toMatchObject({ status: 303, location: '/_trial' })
  expect(connections[0].disconnect).toHaveBeenCalledOnce()
  const stopped = await panel()
  expect(stopped.text).toContain('action="/_trial/start"')
  expect(stopped.text).not.toContain(first.code)
  expect(stopped.text).not.toContain(address)
  expect((await action('start', '')).status).toBe(403)
  expect(connections).toHaveLength(1)
  expect(await action('start', stopped.nonce)).toMatchObject({ status: 303, location: '/_trial' })
  expect(connections).toHaveLength(2)
  connections[0].onExit('上一轮结束')
  const second = await panel()
  expect(second.code).toBeTruthy()
  expect(second.code).not.toBe(first.code)
  expect(second.passwords).toEqual(first.passwords)
  expect(connections[1].disconnect).not.toHaveBeenCalled()
  connections[1].onExit('本轮断开')
  expect((await panel()).invite).toBe('')
}, 30_000)

it('本机店和内测店的买家及员工 Cookie 互不覆盖，改密后隐藏临时密码，重启沿用首次创建的账号', async () => {
  const localAdmin = await request(shop, '/api/admin/setup', { ...buyer('local_owner'), name: '本机店主' })
  const localBuyer = await request(shop, '/api/auth/register', buyer('local_buyer'))
  expect(localAdmin.cookie).toMatch(/^shop_staff=/)
  expect(localBuyer.cookie).toMatch(/^shop_buyer=/)
  await launch()
  const first = await panel()
  expect([...first.passwords.keys()].sort()).toEqual(['owner', 'player_a', 'player_b', 'support'])
  const password = first.passwords.get('owner')
  const owner = await request(trial, '/api/admin/login', { username: 'owner', password })
  expect(owner.cookie).toMatch(/^trial_shop_staff=/)
  expect(owner.data.mustChangePassword).toBe(true)
  const customer = await request(trial, '/api/auth/register', buyer('trial_buyer'))
  expect(customer.cookie).toMatch(/^trial_shop_buyer=/)

  const local = localAdmin.cookie + '; ' + localBuyer.cookie
  const testing = owner.cookie + '; ' + customer.cookie
  for (const [app, foreign] of [[shop, testing], [trial, local]]) {
    expect((await request(app, '/api/admin/me', undefined, foreign)).status).toBe(401)
    expect((await request(app, '/api/auth/me', undefined, foreign)).data).toBeNull()
  }
  const both = local + '; ' + testing
  for (const [app, adminName, buyerName] of [[shop, 'local_owner', 'local_buyer'], [trial, 'owner', 'trial_buyer']]) {
    expect((await request(app, '/api/admin/me', undefined, both)).data.username).toBe(adminName)
    expect((await request(app, '/api/auth/me', undefined, both)).data.username).toBe(buyerName)
  }

  const newPassword = randomUUID()
  const changed = await request(trial, '/api/admin/me/password', { oldPassword: password, newPassword }, both)
  expect(changed.data.mustChangePassword).toBe(false)
  expect(changed.cookie).toMatch(/^trial_shop_staff=/)
  const updated = await panel()
  expect(updated.text).not.toContain(password)
  expect(updated.text).not.toContain(newPassword)
  expect(updated.passwords.get('support')).toBe(first.passwords.get('support'))
  expect(updated.passwords.size).toBe(3)

  await trial.close()
  trial = await startTrial(options)
  const restarted = await panel()
  expect(restarted.nonce).not.toBe(first.nonce)
  expect((await action('stop', first.nonce)).status).toBe(403)
  expect(restarted.passwords.size).toBe(0)
  const login = await request(trial, '/api/admin/login', { username: 'owner', password: newPassword })
  expect(login.data).toMatchObject({ username: 'owner', mustChangePassword: false })
  const staff = await request(trial, '/api/admin/staff/list', undefined, login.cookie)
  expect(staff.data.map(s => s.username).sort()).toEqual([...first.passwords.keys()].sort())
  await trial.close()
  const initialPasswords = new Map(first.passwords)
  initialPasswords.set('player_b', randomUUID())
  trial = await startTrial({ ...options, initialPasswords })
  const handoff = await panel()
  expect(initialPasswords.size).toBe(0)
  expect([...handoff.passwords.keys()].sort()).toEqual(['player_a', 'support'])
  expect(handoff.passwords.get('support')).toBe(first.passwords.get('support'))
  expect(handoff.invite).not.toContain(first.passwords.get('support'))
  expect(handoff.text).not.toContain(newPassword)
  expect((await request(trial, '/api/auth/me', undefined, customer.cookie)).data.username).toBe('trial_buyer')
  expect(shop.db.load('users').map(u => u.username)).toEqual(['local_buyer'])
  const output = JSON.stringify(logs.mock.calls)
  for (const secret of [first.code, first.nonce, ...first.passwords.values(), newPassword]) {
    expect(output).not.toContain(secret)
  }
}, 30_000)
