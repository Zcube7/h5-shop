// 线上模式：只认转发来的 HTTPS 来源，先输访问口令；商城可关闭；v6 → v7 订单资料表升级。
import { randomUUID } from 'node:crypto'
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ACCESS_FILE, readAccess, rotateAccess } from '../server/access.mjs'
import { SCHEMA_VERSION } from '../server/database.mjs'
import { startServer } from '../server/index.mjs'
import { migratePeople } from '../server/people-v4.mjs'
import { readAccessMode, readOrigin, readPort, startServe } from '../server/serve.mjs'
import { legacyDatabase, sampleV3 } from './fixtures/legacy-db.js'
import { localShop } from './local-helpers.js'

const host = 'admin.example.test'
const origin = 'https://' + host
const env = { SHOP_PUBLIC_ORIGIN: origin }
let root, app

beforeEach(() => { root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-shop-serve-')) })
afterEach(async () => {
  await app?.close()
  app = null
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

// 先按本机版建好管理员，线上模式不开放初次建店。
async function seedOwner() {
  const local = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
  try {
    const password = randomUUID()
    const res = await fetch(local.origin + '/api/admin/setup', {
      method: 'POST', headers: { Origin: local.origin, 'Content-Type': 'application/json', 'Idempotency-Key': randomUUID() },
      body: JSON.stringify({ username: 'owner', name: '店主', password, confirmPassword: password }),
    })
    expect((await res.json()).code).toBe(0)
    return password
  } finally { await local.close() }
}

const serve = () => startServe({ root, env, port: 0, autoBackup: false, kook: { env: {} } })

function send(path, { cookie, body, headers = {} } = {}) {
  const method = body === undefined ? 'GET' : 'POST'
  const h = { host, 'x-forwarded-proto': 'https' }
  if (cookie) h.cookie = cookie
  if (method === 'POST') {
    h.origin = origin
    h['content-type'] = typeof body === 'string' ? 'application/x-www-form-urlencoded' : 'application/json'
  }
  for (const [name, value] of Object.entries(headers)) {
    if (value == null) delete h[name]
    else h[name] = value
  }
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port: Number(new URL(app.origin).port), setHost: false, agent: false, path, method, headers: h }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text, json: () => JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(typeof body === 'string' ? body : body === undefined ? undefined : JSON.stringify(body))
  })
}

async function enter(code) {
  const res = await send('/admin.html', { body: new URLSearchParams({ code }).toString() })
  expect(res.status).toBe(303)
  const [pair, ...flags] = res.headers['set-cookie'][0].split(/;\s*/)
  expect(pair).toMatch(/^__Host-shop_trial=\d{13}\.[a-f0-9]{32}\.[a-f0-9]{64}$/)
  expect(flags).toEqual(expect.arrayContaining(['Path=/', 'Secure', 'HttpOnly', 'Max-Age=604800']))
  return pair
}

describe('线上入口', () => {
  it('地址、端口和口令文件缺一不可；没有员工的空店不能在线上启动', async () => {
    for (const bad of ['', 'http://admin.example.test', 'https://Admin.example.test', 'https://admin.example.test/x', 'https://admin.example.test:8443', 'https://u:p@admin.example.test']) {
      expect(() => readOrigin(bad)).toThrow(/SHOP_PUBLIC_ORIGIN/)
    }
    expect(readOrigin('https://admin.example.test/')).toBe(origin)
    expect(readPort(undefined)).toBe(4199)
    for (const bad of ['0', '80', '70000', 'abc', '4199.5']) expect(() => readPort(bad)).toThrow(/SHOP_PORT/)
    await expect(serve()).rejects.toThrow(/access:rotate/)
    rotateAccess(root)
    await expect(serve()).rejects.toThrow(/还没有员工账号/)
    writeFileSync(join(root, ACCESS_FILE), '{"digest":"x"}')
    expect(() => readAccess(root)).toThrow(/损坏/)
  })

  it('先输访问口令再登录；口令只存哈希，通行凭证重启后仍有效，换口令后全部失效', async () => {
    const password = await seedOwner()
    const code = rotateAccess(root)
    const saved = readFileSync(join(root, ACCESS_FILE), 'utf8')
    expect(saved).not.toContain(code)
    if (process.platform !== 'win32') expect(statSync(join(root, ACCESS_FILE)).mode & 0o077).toBe(0)
    app = await serve()

    expect((await send('/api/shop/info')).json()).toMatchObject({ code: 403, message: '请先打开后台首页输入访问口令' })
    const page = await send('/admin.html')
    expect(page.text).toContain('输入访问口令')
    expect(page.text).not.toContain('内测')
    const wrong = await send('/admin.html', { body: 'code=nope' })
    expect(wrong.status).toBe(403)
    expect(wrong.text).toContain('访问口令不正确')

    const pass = await enter(code)
    expect((await send('/api/admin/me', { cookie: pass })).json().code).toBe(401)
    expect((await send('/api/admin/setup', { cookie: pass, body: {} })).json()).toMatchObject({ code: 403, message: '此功能仅限本机使用' })
    // 来源不对、不是 HTTPS 转发的请求一律拒绝。
    expect((await send('/api/admin/me', { cookie: pass, headers: { host: 'evil.test' } })).json().code).toBe(403)
    expect((await send('/api/admin/me', { cookie: pass, headers: { 'x-forwarded-proto': 'http' } })).json().code).toBe(403)
    // 伪造或篡改的通行凭证无效。
    const forged = pass.replace(/.$/, (c) => (c === 'a' ? 'b' : 'a'))
    expect((await send('/api/admin/me', { cookie: forged })).json().code).toBe(403)

    const login = await send('/api/admin/login', { cookie: pass, body: { username: 'owner', password }, headers: { 'idempotency-key': randomUUID() } })
    expect(login.json().code).toBe(0)
    const session = login.headers['set-cookie'][0].split(';')[0]
    expect(session).toMatch(/^__Host-shop_staff=/)
    const both = pass + '; ' + session
    expect((await send('/api/admin/me', { cookie: both })).json().data.username).toBe('owner')

    await app.close()
    app = await serve()
    expect((await send('/api/admin/me', { cookie: both })).json().data.username).toBe('owner')

    const next = rotateAccess(root)
    expect(next).not.toBe(code)
    await app.close()
    app = await serve()
    expect((await send('/api/admin/me', { cookie: both })).json().code).toBe(403)
    expect((await send('/admin.html', { body: new URLSearchParams({ code }).toString() })).status).toBe(403)
    const renewed = await enter(next)
    expect((await send('/api/admin/me', { cookie: renewed + '; ' + session })).json().data.username).toBe('owner')
  })
})

describe('不用访问口令（SHOP_ACCESS=off）', () => {
  it('直接用员工账号登录，但仍只接受转发来的 HTTPS 请求，初次建店照样关闭', async () => {
    expect(readAccessMode('')).toBe(true)
    expect(readAccessMode('ON')).toBe(true)
    expect(readAccessMode('off')).toBe(false)
    expect(() => readAccessMode('no')).toThrow(/SHOP_ACCESS/)
    const password = await seedOwner()
    // 没有生成过口令文件也能启动。
    app = await startServe({ root, env: { ...env, SHOP_ACCESS: 'off' }, port: 0, autoBackup: false, kook: { env: {} } })
    expect(app.accessCode).toBe(false)

    const page = await send('/admin.html')
    expect(page.status).toBe(200)
    expect(page.text).not.toContain('访问口令')
    expect(page.headers['x-robots-tag']).toContain('noindex')
    expect((await send('/api/admin/me')).json().code).toBe(401)
    expect((await send('/api/admin/setup', { body: {} })).json()).toMatchObject({ code: 403, message: '此功能仅限本机使用' })
    expect((await send('/api/admin/me', { headers: { host: 'evil.test' } })).json().code).toBe(403)
    expect((await send('/api/admin/me', { headers: { 'x-forwarded-proto': 'http' } })).json().code).toBe(403)
    expect((await send('/api/admin/login', { body: { username: 'owner', password }, headers: { origin: 'https://evil.test' } })).json().code).toBe(403)

    const login = await send('/api/admin/login', { body: { username: 'owner', password }, headers: { 'idempotency-key': randomUUID() } })
    expect(login.json().code).toBe(0)
    const [pair, ...flags] = login.headers['set-cookie'][0].split(/;\s*/)
    expect(pair).toMatch(/^__Host-shop_staff=/)
    expect(flags).toEqual(expect.arrayContaining(['Path=/', 'Secure', 'HttpOnly']))
    expect((await send('/api/admin/me', { cookie: pair })).json().data.username).toBe('owner')
  })
})

describe('页面文件缓存', () => {
  it('带哈希的构建产物让浏览器长期缓存，入口页、无哈希文件和找不到的文件不缓存', async () => {
    await seedOwner()
    app = await startServe({ root, env: { ...env, SHOP_ACCESS: 'off' }, port: 0, autoBackup: false, kook: { env: {} } })
    const html = await send('/admin.html')
    expect(html.headers['cache-control']).toBe('no-store')
    const script = html.text.match(/\.\/(assets\/[\w.-]+\.js)"/)[1]
    const asset = await send('/' + script)
    expect(asset.status).toBe(200)
    expect(asset.headers['cache-control']).toBe('private, max-age=31536000, immutable')
    expect((await send('/brand/favicon.png')).headers['cache-control']).toBe('no-store')
    const missing = await send('/assets/missing-AbCd1234.js')
    expect(missing.status).toBe(404)
    expect(missing.headers['cache-control']).toBe('no-store')
    expect((await send('/api/admin/me')).headers['cache-control']).toBe('no-store')
  })
})

describe('关闭商城', () => {
  it('关闭后买家接口和商城首页都不可用，店铺信息和后台照常；重新打开后恢复', async () => {
    const shop = await localShop()
    try {
      const admin = shop.client()
      const password = randomUUID()
      await admin.post('/admin/setup', { username: 'owner', name: '店主', password, confirmPassword: password })
      const buyer = shop.client()
      await buyer.post('/auth/register', { username: 'buyer_a', password, confirmPassword: password })
      expect((await admin.get('/admin/settings')).shopOpen).toBe(true)

      await admin.post('/admin/settings', { shopOpen: false })
      expect((await admin.get('/admin/settings')).shopOpen).toBe(false)
      for (const [path, options] of [
        ['/goods/detail?id=top-02'], ['/orders/list'], ['/auth/me'],
        ['/auth/register', { method: 'POST', body: { username: 'buyer_b', password, confirmPassword: password } }],
        ['/auth/login', { method: 'POST', body: { username: 'buyer_a', password } }],
      ]) expect(await buyer.request(path, options), path).toMatchObject({ code: 403, message: '商城暂未开放' })
      expect((await buyer.get('/shop/info')).shopName).toBeTruthy()
      expect((await admin.get('/admin/assisted/goods')).length).toBeGreaterThan(0)
      const home = await fetch(shop.origin + '/', { headers: { 'Sec-Fetch-Mode': 'navigate' } })
      const html = await home.text()
      expect(html).toContain('商城暂未开放')
      expect(html).not.toContain('<script')

      await admin.post('/admin/settings', { shopOpen: true })
      expect((await buyer.get('/goods/detail', { id: 'top-02' })).id).toBe('top-02')
      const log = await admin.get('/admin/audit', { keyword: '修改店铺设置' })
      expect(log.list.length).toBeGreaterThanOrEqual(2)
    } finally { await shop.close() }
  })
})

describe('v6 → v7', () => {
  it('启动时先备份 v6，重建订单资料表允许 KOOK 联系方式，已有资料原样保留', async () => {
    legacyDatabase(root, 3, sampleV3)
    const file = join(root, 'shop.sqlite')
    const sql = new DatabaseSync(file)
    let before
    try {
      sql.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
      migratePeople(sql)
      sql.exec('PRAGMA user_version=4; COMMIT; PRAGMA foreign_keys=ON')
      sql.exec(readFileSync(new URL('../server/roster-v5.sql', import.meta.url), 'utf8'))
      sql.exec(readFileSync(new URL('../server/roster-v6.sql', import.meta.url), 'utf8'))
      sql.exec('PRAGMA user_version=6')
      before = sql.prepare('SELECT * FROM order_details ORDER BY order_id').all()
      expect(() => sql.prepare("UPDATE order_details SET contact_type='kook'").run()).toThrow(/CHECK/)
    } finally { sql.close() }
    expect(before.length).toBeGreaterThan(0)

    const server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
    try {
      const { sql: live } = server.db
      expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(7)
      expect(live.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
      expect(live.prepare('SELECT * FROM order_details ORDER BY order_id').all()).toEqual(before)
      live.prepare("UPDATE order_details SET contact_type='kook' WHERE order_id=?").run(before[0].order_id)
      expect(() => live.prepare("UPDATE order_details SET contact_type='line'").run()).toThrow(/CHECK/)
      expect(live.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    } finally { await server.close() }
    const upgrades = readdirSync(join(root, 'backups')).filter((n) => n.startsWith('upgrade-'))
    expect(upgrades).toHaveLength(1)
  })
})
