// 小程序通道：微信登录、打手绑定和令牌。微信的登录接口用假实现，不连接微信。
import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { rotateAccess } from '../server/access.mjs'
import { startServer } from '../server/index.mjs'
import { digest } from '../server/media.mjs'
import { startServe } from '../server/serve.mjs'
import { readConfig } from '../server/wechat.mjs'
import { fakeWechat, localShop } from './local-helpers.js'

const send = (api, path, body = {}, headers) => api.request(path, { method: 'POST', body, headers })
const me = (api) => api.request('/admin/me')

// 店主、两名打手和一名客服。员工的密码还是管理员设的临时密码。
async function staffed(shop) {
  const admin = shop.client()
  const password = randomUUID()
  await admin.post('/admin/setup', { username: 'owner', name: '店主', password, confirmPassword: password })
  const add = async (username, name, role) => {
    const password = randomUUID()
    const { id } = await admin.post('/admin/staff/save', { username, name, role, password, games: role === 'booster' ? ['df-top'] : [] })
    return { id, username, name, password }
  }
  return { admin, a: await add('player_a', '小林', 'booster'), b: await add('player_b', '小江', 'booster'), cs: await add('support', '客服', 'cs') }
}

async function bind(shop, code, staff) {
  const mp = shop.mp()
  await mp.login(code)
  await mp.post('/mp/bind/staff', { username: staff.username, password: staff.password })
  return mp
}

it('AppID 和密钥只在格式正确时生效', () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-shop-wechat-'))
  try {
    const appid = 'wx' + 'a1'.repeat(8)
    const secret = 'b2'.repeat(16)
    expect(readConfig(root, {})).toEqual({})
    expect(readConfig(root, { SHOP_WECHAT_APPID: ' ' + appid + '\n', SHOP_WECHAT_SECRET: secret })).toEqual({ appid, secret })
    expect(readConfig(root, { SHOP_WECHAT_APPID: appid }).error).toMatch(/格式不正确/)
    expect(readConfig(root, { SHOP_WECHAT_APPID: 'appid', SHOP_WECHAT_SECRET: secret }).error).toMatch(/格式不正确/)
  } finally { rmSync(root, { recursive: true }) }
})

it('没有配置 AppID 和密钥时，小程序通道不启用', async () => {
  const shop = await localShop()
  try {
    const { admin } = await staffed(shop)
    const mp = shop.mp()
    expect(await send(mp, '/mp/login', { code: 'alice' })).toMatchObject({ code: 503, message: '小程序尚未配置' })
    expect(await admin.get('/admin/mp/status')).toMatchObject({ configured: false, buyer: false, booster: false })
    expect((await send(admin, '/admin/mp/settings', { booster: true })).code).toBe(409)
    mp.token = 'mp.' + '0'.repeat(64)
    expect((await me(mp)).code).toBe(403)
    expect((await send(mp, '/mp/bind/staff', { username: 'owner', password: 'x' })).code).toBe(401)
  } finally { await shop.close() }
}, 30000)

it('打手用账号密码绑定微信，改掉临时密码后进入工作台；小程序令牌和网页登录互不通用', async () => {
  const shop = await localShop({ wechat: fakeWechat() })
  try {
    const { admin, a, cs } = await staffed(shop)
    expect(await admin.post('/admin/mp/settings', { booster: true })).toMatchObject({ configured: true, booster: true, buyer: false, staffBound: 0 })
    expect((await send(admin, '/admin/mp/settings', { booster: 'yes' })).code).toBe(400)

    const mp = shop.mp()
    expect((await send(mp, '/mp/login', { code: 'bad-code' })).code).toBe(401)
    expect((await send(mp, '/mp/login', { code: 'has space' })).code).toBe(400)
    expect((await send(mp, '/mp/login')).code).toBe(400)
    // 请求体里自报的 openid 不起作用，身份只认微信换回来的。
    const first = await send(mp, '/mp/login', { code: 'alice', openid: 'openid-someone-else' })
    expect(first.headers.get('set-cookie')).toBeNull()
    expect(first.data).toEqual({
      token: expect.stringMatching(/^mp\.[0-9a-f]{64}$/), expires: expect.any(Number),
      open: { buyer: false, booster: true }, bound: { buyer: false, staff: false }, buyer: null, staff: null,
    })
    expect(shop.db.sql.prepare('SELECT openid FROM wechat_accounts').all()).toEqual([{ openid: 'openid-alice' }])
    expect(JSON.stringify(shop.db.sql.prepare('SELECT * FROM wechat_sessions').all())).not.toContain(first.data.token.slice(3))
    expect((await send(mp, '/mp/bind/staff', a)).code).toBe(401)
    mp.token = first.data.token
    expect((await me(mp)).code).toBe(401)

    expect((await send(mp, '/mp/bind/staff', { username: a.username, password: 'wrong-password' })).code).toBe(400)
    expect((await send(mp, '/mp/bind/staff', { username: 'nobody', password: 'wrong-password' })).code).toBe(400)
    expect(await send(mp, '/mp/bind/staff', cs)).toMatchObject({ code: 403, message: expect.stringContaining('只支持打手账号') })
    const bound = await mp.post('/mp/bind/staff', { username: ' Player_A ', password: a.password })
    expect(bound).toEqual({
      id: a.id, open: { buyer: false, booster: true }, bound: { buyer: false, staff: true }, buyer: null,
      staff: { id: a.id, name: '小林', mustChangePassword: true },
    })

    // 临时密码没改之前只能看自己和改密码。
    expect((await mp.get('/admin/me')).role).toBe('booster')
    expect(await mp.request('/admin/booster/workbench')).toMatchObject({ code: 403, message: '请先修改临时密码' })
    const web = shop.client()
    await web.post('/admin/login', a)
    const password = randomUUID()
    const changed = await send(mp, '/admin/me/password', { oldPassword: a.password, newPassword: password })
    expect(changed.code).toBe(0)
    expect(changed.headers.get('set-cookie')).toBeNull()
    expect(changed.data.mustChangePassword).toBe(false)
    // 网页上的旧登录失效，小程序这边的绑定保留，也没有多出网页会话。
    expect((await me(web)).code).toBe(401)
    expect((await mp.get('/admin/booster/workbench')).tabs).toBeTruthy()
    expect(shop.db.sql.prepare("SELECT count(*) AS n FROM sessions WHERE realm='staff' AND subject=?").get(a.id).n).toBe(0)

    const plain = async (headers) => (await (await fetch(shop.origin + '/api/admin/me', { headers })).json()).code
    expect(await plain({ Cookie: 'shop_staff=' + mp.token })).toBe(401)
    const login = await fetch(shop.origin + '/api/admin/login', {
      method: 'POST', headers: { Origin: shop.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: a.username, password }),
    })
    const session = /shop_staff=([0-9a-f]{64})/.exec(login.headers.get('set-cookie'))[1]
    expect(await plain({ Cookie: 'shop_staff=' + session })).toBe(0)
    expect(await plain({ Authorization: 'Bearer ' + session })).toBe(401)
    expect(await plain({ Authorization: 'Bearer mp.' + session })).toBe(401)
    expect(await plain({ Authorization: 'Basic ' + session })).toBe(401)
    // 带了令牌头就按小程序处理，不再读 Cookie。
    expect(await plain({ Cookie: 'shop_staff=' + session, Authorization: 'Bearer mp.' + '0'.repeat(64) })).toBe(401)
    expect(await plain({ Authorization: 'Bearer ' + mp.token, 'Sec-Fetch-Site': 'cross-site' })).toBe(0)

    const logs = (await admin.get('/admin/audit', { category: 'auth', size: 100 })).list
    expect(logs.find((l) => l.action === 'mp:POST /mp/bind/staff' && l.outcome === 200))
      .toMatchObject({ label: '小程序 · 打手绑定微信', username: 'player_a', target: a.id })
    expect(logs.filter((l) => l.action === 'mp:POST /mp/bind/staff' && l.outcome >= 400).map((l) => l.reason))
      .toEqual(expect.arrayContaining(['绑定小程序时员工密码错误', '员工账号不存在', '非打手账号不能绑定小程序', '请先登录']))
    expect(logs.find((l) => l.action === 'mp:POST /admin/me/password')).toMatchObject({ label: '小程序 · 员工修改密码', outcome: 200 })
    const all = (await admin.get('/admin/audit', { size: 100 })).list
    expect(all.some((l) => l.action.includes('/mp/login'))).toBe(false)
    expect(JSON.stringify(all)).not.toContain('openid-')
  } finally { await shop.close() }
}, 30000)

it('绑定时输错密码，和员工登录共用同一套次数限制', async () => {
  const shop = await localShop({ wechat: fakeWechat() })
  try {
    const { admin, a } = await staffed(shop)
    await admin.post('/admin/mp/settings', { booster: true })
    const mp = shop.mp()
    await mp.login('alice')
    for (let i = 0; i < 6; i++) {
      expect((await send(mp, '/mp/bind/staff', { username: a.username, password: 'wrong-password-' + i })).code).toBe(400)
    }
    expect((await send(mp, '/mp/bind/staff', a)).code).toBe(429)
    expect((await send(shop.client(), '/admin/login', a)).code).toBe(429)
    expect((await admin.get('/admin/mp/status')).staffBound).toBe(0)
  } finally { await shop.close() }
}, 30000)

it('换微信、解绑、改密码、重置密码、停用和调岗之后，原来的微信立即失去打手权限', async () => {
  const shop = await localShop({ wechat: fakeWechat() })
  try {
    const { admin, a, b } = await staffed(shop)
    await admin.post('/admin/mp/settings', { booster: true })
    const phone = await bind(shop, 'phone', a)
    expect(await send(phone, '/mp/bind/staff', b)).toMatchObject({ code: 409, message: expect.stringContaining('已绑定其他打手账号') })

    // 换微信：凭密码把绑定移过去。
    const tablet = await bind(shop, 'tablet', a)
    expect((await me(phone)).code).toBe(401)
    expect((await me(tablet)).code).toBe(0)
    expect((await phone.login('phone')).bound.staff).toBe(false)
    expect((await admin.get('/admin/mp/status')).staffBound).toBe(1)

    expect((await send(tablet, '/mp/unbind', { realm: 'buyer' })).code).toBe(409)
    expect((await send(tablet, '/mp/unbind', { realm: 'admin' })).code).toBe(400)
    expect(await tablet.post('/mp/unbind', { realm: 'staff' })).toMatchObject({ id: a.id, bound: { staff: false }, staff: null })
    expect((await me(tablet)).code).toBe(401)

    await tablet.post('/mp/bind/staff', a)
    expect(await admin.post('/admin/mp/unbind', { realm: 'staff', id: a.id })).toEqual({ id: a.id })
    expect((await me(tablet)).code).toBe(401)
    expect((await send(admin, '/admin/mp/unbind', { realm: 'staff', id: a.id })).code).toBe(409)

    // 管理员重置密码：要用新的临时密码重新绑定。
    await tablet.post('/mp/bind/staff', a)
    const temp = randomUUID()
    await admin.post('/admin/staff/reset-password', { id: a.id, password: temp })
    expect((await me(tablet)).code).toBe(401)
    expect((await send(tablet, '/mp/bind/staff', a)).code).toBe(400)
    a.password = temp
    await tablet.post('/mp/bind/staff', a)

    // 在网页上改密码：小程序那边同样要重新绑定。
    const web = shop.client()
    await web.post('/admin/login', a)
    const next = randomUUID()
    await web.post('/admin/me/password', { oldPassword: a.password, newPassword: next })
    a.password = next
    expect((await me(web)).code).toBe(0)
    expect((await me(tablet)).code).toBe(401)
    await tablet.post('/mp/bind/staff', a)

    await admin.post('/admin/staff/status', { id: a.id, status: 'disabled' })
    expect((await me(tablet)).code).toBe(401)
    expect(await send(tablet, '/mp/bind/staff', a)).toMatchObject({ code: 403, message: '账号已停用，请联系管理员' })
    await admin.post('/admin/staff/status', { id: a.id, status: 'active' })
    expect((await me(tablet)).code).toBe(401)
    expect((await tablet.login('tablet')).bound.staff).toBe(false)

    const other = await bind(shop, 'other', b)
    await admin.post('/admin/staff/save', { id: b.id, username: b.username, name: b.name, role: 'cs', games: [] })
    expect((await me(other)).code).toBe(401)
    expect((await send(other, '/mp/bind/staff', b)).code).toBe(403)
    expect((await admin.get('/admin/mp/status')).staffBound).toBe(0)
    // 即使库里留有非打手的绑定，小程序也不认。
    shop.db.sql.prepare('UPDATE wechat_accounts SET staff_id=? WHERE openid=?').run(b.id, 'openid-other')
    expect((await me(other)).code).toBe(401)
    expect(await other.login('other')).toMatchObject({ bound: { staff: true }, staff: null })
  } finally { await shop.close() }
}, 30000)

it('同一个微信最多保留三个令牌；退出、过期后失效，没绑定的访客不留记录，重启后绑定还在', async () => {
  const shop = await localShop({ wechat: fakeWechat() })
  try {
    const { admin, a } = await staffed(shop)
    await admin.post('/admin/mp/settings', { booster: true })
    const devices = []
    for (let i = 0; i < 4; i++) {
      devices.push(shop.mp())
      await devices[i].login('alice')
    }
    await devices[3].post('/mp/bind/staff', a)
    expect((await me(devices[0])).code).toBe(401)
    for (const mp of devices.slice(1)) expect((await mp.get('/admin/me')).id).toBe(a.id)

    expect((await send(devices[1], '/mp/logout')).code).toBe(0)
    expect((await me(devices[1])).code).toBe(401)
    expect((await send(devices[1], '/mp/logout')).code).toBe(401)

    shop.db.sql.prepare('UPDATE wechat_sessions SET expires=? WHERE digest=?').run(Date.now() - 1, digest(devices[2].token))
    expect((await me(devices[2])).code).toBe(401)

    const visitor = shop.mp()
    await visitor.login('visitor')
    shop.db.sql.prepare("UPDATE wechat_sessions SET expires=0 WHERE openid='openid-visitor'").run()
    await devices[3].login('alice')
    expect(shop.db.sql.prepare('SELECT openid FROM wechat_accounts').all()).toEqual([{ openid: 'openid-alice' }])
    expect(shop.db.sql.prepare('SELECT count(*) AS n FROM wechat_sessions').get().n).toBe(2)

    await shop.restart()
    expect((await devices[3].get('/admin/me')).id).toBe(a.id)
  } finally { await shop.close() }
}, 30000)

// 线上模式的原始请求：自己写 Host 和转发头。
function raw(port, path, headers, body) {
  return new Promise((resolve, reject) => {
    const req = request({ hostname: '127.0.0.1', port, setHost: false, agent: false, path, method: body ? 'POST' : 'GET', headers }, (res) => {
      let text = ''
      res.setEncoding('utf8')
      res.on('data', (chunk) => { text += chunk })
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, ...JSON.parse(text) }))
    })
    req.on('error', reject)
    req.end(body && JSON.stringify(body))
  })
}

it('线上模式下小程序同样只认本站域名和 HTTPS；开着访问口令时小程序不可用', async () => {
  const root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-shop-mp-serve-'))
  const host = 'admin.example.test'
  const env = { SHOP_PUBLIC_ORIGIN: 'https://' + host }
  const json = { host, 'x-forwarded-proto': 'https', 'content-type': 'application/json' }
  let app
  try {
    const local = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} }, wechat: { env: {} } })
    try {
      const password = randomUUID()
      const res = await fetch(local.origin + '/api/admin/setup', {
        method: 'POST', headers: { Origin: local.origin, 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: 'owner', name: '店主', password, confirmPassword: password }),
      })
      expect((await res.json()).code).toBe(0)
    } finally { await local.close() }

    const serve = (extra) => startServe({ root, env: { ...env, ...extra }, port: 0, autoBackup: false, kook: { env: {} }, wechat: fakeWechat() })
    app = await serve({ SHOP_ACCESS: 'off' })
    let port = Number(new URL(app.origin).port)
    const ok = await raw(port, '/api/mp/login', json, { code: 'alice' })
    expect(ok.code).toBe(0)
    expect(ok.headers['set-cookie']).toBeUndefined()
    const auth = { ...json, authorization: 'Bearer ' + ok.data.token }
    expect((await raw(port, '/api/mp/unbind', auth, { realm: 'staff' })).code).toBe(409)
    expect((await raw(port, '/api/mp/login', { ...json, 'x-forwarded-proto': 'http' }, { code: 'alice' })).code).toBe(403)
    expect((await raw(port, '/api/mp/login', { ...json, host: 'other.example.test' }, { code: 'alice' })).code).toBe(403)
    expect((await raw(port, '/api/mp/unbind', { ...auth, host: '127.0.0.1:' + port }, { realm: 'staff' })).code).toBe(403)
    expect((await raw(port, '/api/mp/login', { ...json, 'content-type': 'text/plain' }, { code: 'alice' })).code).toBe(415)
    await app.close()

    rotateAccess(root)
    app = await serve()
    port = Number(new URL(app.origin).port)
    expect(await raw(port, '/api/mp/login', json, { code: 'alice' })).toMatchObject({ code: 403, message: '已开启访问口令，小程序暂不可用' })
    expect((await raw(port, '/api/admin/me', auth)).code).toBe(403)
  } finally {
    await app?.close()
    rmSync(root, { recursive: true, force: true, maxRetries: 3 })
  }
}, 30000)
