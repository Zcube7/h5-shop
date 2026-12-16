import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { createServer, request } from 'node:http'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createApi } from '../server/api.mjs'
import { openDatabase } from '../server/database.mjs'
import { shopHandler } from '../server/index.mjs'
import { createGate } from '../server/trial-gate.mjs'

// 仅用 HTTP 请求头模拟转发后的来源。监听地址和请求目的地始终是回环地址。
const loopback = '127.0.0.1'
const host = 'sample.trycloudflare.com'
const origin = 'https://' + host
const code = 'trial-code_12345'
const product = '/api/goods/detail?id=secret-01'
const formType = 'application/x-www-form-urlencoded'
const temp = realpathSync(tmpdir())
const week = 7 * 24 * 60 * 60 * 1000
let root, db, gate, server

async function listen(expiresAt) {
  root = mkdtempSync(join(temp, 'h5shop-trial-'))
  db = openDatabase(root)
  gate = createGate({ code, expiresAt })
  server = createServer(shopHandler(createApi(db), () => origin, { gate }))
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, loopback, resolve)
  })
}

afterEach(async () => {
  vi.restoreAllMocks()
  gate?.close()
  if (server?.listening) await new Promise((resolve) => server.close(resolve))
  db?.close()
  if (root && dirname(realpathSync(root)) === temp && /^h5shop-trial-[a-zA-Z0-9]{6}$/.test(basename(root))) {
    rmSync(root, { recursive: true, maxRetries: 3 })
  }
  root = db = gate = server = null
})

function send(path, { cookie, body, headers = {} } = {}) {
  const method = body === undefined ? 'GET' : 'POST'
  const h = { host, 'x-forwarded-proto': 'https' }
  if (cookie) h.cookie = cookie
  if (method === 'POST') {
    h.origin = origin
    h['content-type'] = typeof body === 'string' ? formType : 'application/json'
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value == null) delete h[name]
    else h[name] = value
  }
  return new Promise((resolve, reject) => {
    const req = request({
      hostname: loopback, port: server.address().port, setHost: false, agent: false,
      path, method, headers: h,
    }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', chunk => { text += chunk })
      res.on('error', reject)
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    req.on('error', reject)
    req.end(typeof body === 'string' ? body : JSON.stringify(body))
  })
}

function secureCookie(response, name) {
  const cookies = response.headers['set-cookie']
  expect(cookies).toHaveLength(1)
  const [pair, ...flags] = cookies[0].split(/;\s*/)
  expect(pair.startsWith('__Host-' + name + '=')).toBe(true)
  expect(pair.split('=')[1]).toBeTruthy()
  expect(flags).toEqual(expect.arrayContaining(['Path=/', 'Secure', 'HttpOnly']))
  expect(flags.some(flag => /^Domain=/i.test(flag))).toBe(false)
  return pair
}

const validForm = new URLSearchParams({ code }).toString()
async function enter(path = '/') {
  const response = await send(path, { body: validForm })
  expect(response.status).toBe(303)
  expect(response.headers.location).toBe(path)
  const pass = secureCookie(response, 'shop_trial')
  expect(pass).not.toContain(code)
  return pass
}

it('必须明确指定截止时间或传入 null，遗漏和非法参数不能意外开启长期访问', () => {
  expect(() => createGate({ code })).toThrow()
  for (const expiresAt of [undefined, NaN, Infinity, false, '']) {
    expect(() => createGate({ code, expiresAt })).toThrow()
  }
  expect(() => createGate({ code: '', expiresAt: null })).toThrow()
})

it('长期内测仍须输入邀请码，七天后旧通行证失效，原邀请码可重新进入直到手动关闭', async () => {
  const now = Date.now()
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now)
  await listen(null)
  expect((await send(product)).status).toBe(403)
  expect((await send('/', { body: 'code=wrong' })).status).toBe(403)
  const response = await send('/', { body: validForm })
  expect(response.status).toBe(303)
  const cookie = secureCookie(response, 'shop_trial')
  expect(response.headers['set-cookie'][0]).toMatch(/;\s*Max-Age=604800(?:;|$)/)
  clock.mockReturnValue(now + week - 1)
  expect((await send(product, { cookie })).status).toBe(200)
  clock.mockReturnValue(now + week)
  // 即使浏览器强行带回到期 Cookie，服务端也不再承认它。
  expect((await send(product, { cookie })).status).toBe(403)
  expect((await send('/', { cookie })).text).toContain('name="code"')
  const renewed = await enter('/admin.html')
  expect(renewed).not.toBe(cookie)
  expect((await send(product, { cookie: renewed })).status).toBe(200)
  expect((await send(product, { cookie })).status).toBe(403)
  gate.close()
  expect((await send(product, { cookie: renewed })).status).toBe(403)
  expect((await send('/', { body: validForm })).status).toBe(403)
})

describe('邀请内测访问（本机模拟隧道）', () => {
  let expiresAt
  beforeEach(async () => {
    expiresAt = Date.now() + 60_000
    await listen(expiresAt)
  })

  it('限时内测将通行证有效期限制在本轮剩余时间内', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(expiresAt - 5000)
    const response = await send('/', { body: validForm })
    expect(response.status).toBe(303)
    expect(response.headers['set-cookie'][0]).toMatch(/;\s*Max-Age=5(?:;|$)/)
  })

  it.each(['/', '/admin.html'])('%s 未通行只显示邀请页，正确表单通行后可以读取商品', async (path) => {
    const page = await send(path)
    expect(page.status).toBe(200)
    expect(page.headers['content-type']).toMatch(/^text\/html/)
    expect(page.headers['cache-control']).toContain('no-store')
    expect(page.text).toMatch(/<form\b[^>]*method="post"/i)
    expect(page.text).toContain('name="code"')
    expect(page.text).not.toContain(code)
    expect(page.headers['set-cookie']).toBeUndefined()

    const wrong = await send(path, { body: 'code=incorrect' })
    expect(wrong.status).toBe(403)
    expect(wrong.headers['set-cookie']).toBeUndefined()
    expect((await send(path, { body: { code } })).status).toBe(415)
    const cookie = await enter(path)
    const response = await send(product, { cookie })
    expect(response.status).toBe(200)
    expect(JSON.parse(response.text)).toMatchObject({ code: 0, data: { id: 'secret-01' } })
  })

  it('接口、脚本和图片均要求通行，控制面板和首位管理员初始化始终仅限本机', async () => {
    for (const path of ['/api', product, '/assets', '/assets/example.js', '/products/df-secret/01-thumb.webp', '/brand/favicon.png']) {
      expect((await send(path)).status, path).toBe(403)
    }
    const owner = { name: '店长', username: 'owner', password: 'test-pass1', confirmPassword: 'test-pass1' }
    for (const cookie of [undefined, await enter()]) {
      for (const path of ['/_trial', '/_trial/status']) {
        expect((await send(path, { cookie })).status).toBe(403)
      }
      expect((await send('/api/admin/setup', { cookie, body: owner })).status).toBe(403)
    }
    expect(db.load('staff')).toEqual([])
  })

  it('拒绝缺失或不匹配的 HTTPS 转发信息、主机及写请求来源', async () => {
    for (const headers of [
      { 'x-forwarded-proto': null }, { 'x-forwarded-proto': 'http' }, { 'x-forwarded-proto': 'https, http' },
      { host: 'other.invalid' }, { origin: null }, { origin: 'https://other.invalid' }, { 'sec-fetch-site': 'cross-site' },
    ]) {
      const response = await send('/', { body: validForm, headers })
      expect(response.status, JSON.stringify(headers)).toBe(403)
      expect(response.headers['set-cookie']).toBeUndefined()
    }
    // Node 自身也可在请求进入处理器前拒绝缺少 Host 的 HTTP/1.1。
    expect([400, 403]).toContain((await send('/', { headers: { host: null } })).status)
    const cookie = await enter()
    expect((await send(product, { cookie, headers: { 'x-forwarded-proto': null } })).status).toBe(403)
    expect((await send('/api/auth/logout', { cookie, body: {}, headers: { origin: null } })).status).toBe(403)
  })

  it('买家账号与邀请通行分开验证，通行本身不授予后台身份', async () => {
    const pass = await enter()
    const response = await send('/api/auth/register', { cookie: pass, body: {
      username: 'trial_user', password: 'test-pass1', confirmPassword: 'test-pass1',
    } })
    expect(response.status).toBe(200)
    const buyer = secureCookie(response, 'shop_buyer')
    const cookie = pass + '; ' + buyer
    expect((await send('/api/auth/me', { cookie: buyer })).status).toBe(403)
    expect(JSON.parse((await send('/api/auth/me', { cookie: pass })).text).data).toBeNull()
    expect(JSON.parse((await send('/api/auth/me', { cookie })).text).data.username).toBe('trial_user')
    expect((await send('/api/admin/me', { cookie })).status).toBe(401)
  })

  it.each(['手动关闭', '到期'])('%s后，已有通行、首页和新通行申请同时失效', async (action) => {
    const cookie = await enter()
    expect((await send(product, { cookie })).status).toBe(200)
    if (action === '手动关闭') gate.close()
    else vi.spyOn(Date, 'now').mockReturnValue(expiresAt)
    expect((await send(product, { cookie })).status).toBe(403)
    expect((await send('/admin.html')).status).toBe(403)
    const retry = await send('/', { body: validForm })
    expect(retry.status).toBe(403)
    expect(retry.headers['set-cookie']).toBeUndefined()
  })
})
