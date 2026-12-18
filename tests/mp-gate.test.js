// 小程序通道：开关、可用的接口范围、图片，以及打手在小程序里从接单到报单的完整流程。
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { servicePrice } from '../src/constants/vip.js'
import { fakeWechat, localShop } from './local-helpers.js'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKu8AAAAASUVORK5CYII='
const send = (api, path, body = {}, headers) => api.request(path, { method: 'POST', body, headers })
const UNSUPPORTED = { code: 403, message: '小程序不支持此操作' }

async function refused(api, routes) {
  for (const [method, path] of routes) {
    const result = await api.request(path, method === 'POST' ? { method, body: {} } : undefined)
    expect(result, method + ' ' + path).toMatchObject(UNSUPPORTED)
  }
}

it('开关默认关闭；打开后打手在小程序里接单、报单，顾客在商城关闭时照常看订单，范围以外的接口一律拒绝', async () => {
  const shop = await localShop({ wechat: fakeWechat() })
  try {
    const admin = shop.client()
    const ownerPassword = randomUUID()
    await admin.post('/admin/setup', { username: 'owner', name: '店主', password: ownerPassword, confirmPassword: ownerPassword })
    const temp = randomUUID()
    const { id: boosterId } = await admin.post('/admin/staff/save', { username: 'player_a', name: '小林', role: 'booster', password: temp, games: ['df-top'] })
    const login = { username: 'player_a', password: temp }

    // 默认两个开关都关着：能登录，但什么都做不了。
    const booster = shop.mp()
    expect((await booster.login('lin')).open).toEqual({ buyer: false, booster: false })
    expect(await send(booster, '/mp/bind/staff', login)).toMatchObject({ code: 403, message: '小程序打手端暂未开放' })
    expect(await booster.request('/admin/me')).toMatchObject({ code: 403, message: '小程序打手端暂未开放' })
    expect(await booster.request('/shop/info')).toMatchObject({ code: 403, message: '小程序顾客端暂未开放' })

    await admin.post('/admin/mp/settings', { booster: true })
    await booster.post('/mp/bind/staff', login)
    await booster.post('/admin/me/password', { oldPassword: temp, newPassword: randomUUID() })
    expect((await booster.post('/admin/me/status', { online: true })).online).toBe(true)
    expect(await booster.get('/admin/games')).toBeTruthy()
    await refused(booster, [
      ['GET', '/admin/orders/list'], ['GET', '/admin/orders/detail'], ['GET', '/admin/workbench/cs'], ['GET', '/admin/staff/list'],
      ['GET', '/admin/settings'], ['POST', '/admin/settings'], ['GET', '/admin/audit'], ['GET', '/admin/mp/status'],
      ['POST', '/admin/mp/settings'], ['POST', '/admin/mp/unbind'], ['POST', '/admin/login'], ['POST', '/admin/logout'], ['POST', '/admin/setup'],
    ])
    expect((await booster.request('/admin/no-such-route')).code).toBe(404)

    // 顾客在后台名册里（没有网页账号），客服代客下一单；管理员核对 KOOK 后发一次性开通码，顾客拿它在小程序里绑定。
    const web = shop.client()
    const kookId = '512345678901234567'
    const { userId } = await admin.post('/admin/customers/save', { kookName: '老顾客', kookId, vipFloor: 0 })
    const quote = await admin.get('/admin/assisted/quote', { goodsId: 'top-02', userId })
    const order = await admin.post('/admin/orders/create', {
      goodsId: 'top-02', optionId: 'p11', expectedAmount: servicePrice(quote.options.find((o) => o.id === 'p11')).price, quantity: 1,
      form: ['PC 国服'], gameId: 'game-8475', teamCode: 'team-6832', userId,
    }, { 'Idempotency-Key': randomUUID() })
    const orderId = order.id
    const issue = async () => (await admin.post('/admin/customers/activation', { id: userId, kookId })).code
    const customer = shop.mp()
    await customer.login('gu')
    const first = await issue()
    expect(await send(customer, '/mp/bind/buyer', { code: first })).toMatchObject({ code: 403, message: '小程序顾客端暂未开放' })
    expect(await customer.request('/orders/counts')).toMatchObject({ code: 403, message: '小程序顾客端暂未开放' })
    await admin.post('/admin/mp/settings', { buyer: true })
    expect((await customer.request('/orders/counts')).code).toBe(401)
    for (const code of ['', 'bad', '0'.repeat(32), first.slice(0, 31)]) {
      expect(await send(customer, '/mp/bind/buyer', { code }), code).toMatchObject({ code: 409, message: '开通码无效或已过期，请联系客服重新获取' })
    }
    expect(await customer.post('/mp/bind/buyer', { code: ' ' + first.toUpperCase() + ' ' }))
      .toEqual({ id: userId, open: { buyer: true, booster: true }, bound: { buyer: true, staff: false }, buyer: { id: userId, nickname: '老顾客' }, staff: null })
    // 开通码只能用一次；过期的不能用；这个微信绑了顾客甲，就不能再绑顾客乙。
    const thief = shop.mp()
    await thief.login('thief')
    expect((await send(thief, '/mp/bind/buyer', { code: first })).code).toBe(409)
    const stale = await issue()
    shop.db.sql.prepare('UPDATE customer_activations SET expires=? WHERE user_id=?').run(Date.now() - 1, userId)
    expect((await send(thief, '/mp/bind/buyer', { code: stale })).code).toBe(409)
    const second = await admin.post('/admin/customers/save', { kookName: '另一位', kookId: '67329', vipFloor: 0 })
    const other = (await admin.post('/admin/customers/activation', { id: second.userId, kookId: '67329' })).code
    expect(await send(customer, '/mp/bind/buyer', { code: other })).toMatchObject({ code: 409, message: '这个微信已绑定其他顾客，请先解除绑定' })
    // 顾客换微信：凭新的开通码绑到新微信，原来的微信立即看不到订单；之后再换回来。
    const tablet = shop.mp()
    await tablet.login('gu-tablet')
    await tablet.post('/mp/bind/buyer', { code: await issue() })
    expect((await customer.request('/orders/counts')).code).toBe(401)
    expect((await tablet.get('/orders/counts')).all).toBe(1)
    await customer.post('/mp/bind/buyer', { code: await issue() })
    expect((await tablet.request('/orders/counts')).code).toBe(401)
    expect(await admin.get('/admin/mp/status')).toMatchObject({ buyer: true, booster: true, buyerBound: 1, staffBound: 1 })
    expect(await customer.login('gu')).toMatchObject({ bound: { buyer: true, staff: false }, buyer: { id: userId, nickname: '老顾客' }, staff: null })
    // 绑定小程序不改变账号性质：仍是没有网页密码的代管顾客，管理员照样可以再发开通码。
    expect(shop.db.load('users').find((u) => u.id === userId).managed).toBe(true)

    // 商城前台关闭：网页买家进不来，小程序顾客照常；保存店铺设置不会冲掉小程序开关。
    await admin.post('/admin/settings', { shopOpen: false })
    expect((await web.request('/orders/counts')).code).toBe(403)
    expect((await customer.get('/orders/counts')).all).toBe(1)
    expect((await customer.get('/orders/list')).list[0].id).toBe(orderId)
    expect((await customer.get('/user/profile')).id).toBe(userId)
    expect((await shop.mp().get('/shop/info')).shopName).toBeTruthy()
    expect(await admin.get('/admin/mp/status')).toMatchObject({ buyer: true, booster: true })
    await refused(customer, [
      ['GET', '/goods/feed'], ['GET', '/goods/detail'], ['GET', '/categories'], ['GET', '/banners'], ['GET', '/boosters'], ['POST', '/orders/create'],
      ['GET', '/auth/me'], ['POST', '/auth/login'], ['POST', '/auth/register'], ['POST', '/auth/logout'], ['POST', '/auth/password'], ['POST', '/auth/recover'],
    ])
    // 没绑定的微信看不到任何订单，也进不了打手端。
    const stranger = shop.mp()
    await stranger.login('stranger')
    expect((await stranger.request('/orders/list')).code).toBe(401)
    expect((await stranger.request('/orders/detail?id=' + orderId)).code).toBe(401)
    expect((await stranger.request('/admin/booster/workbench')).code).toBe(401)

    // 派单 → 小程序接单 → 开始服务 → 小程序报单 → 确认完成。
    const waiting = await admin.get('/admin/orders/detail', { id: orderId })
    const assigned = await admin.post('/admin/orders/dispatch', { orderId, version: waiting.version, boosterIds: [boosterId] })
    expect((await booster.get('/admin/booster/workbench')).tabs).toBeTruthy()
    const accepted = await booster.post('/admin/booster/accept', { orderId, version: assigned.version })
    expect(accepted.status).toBe('awaitingStart')
    const ready = await admin.get('/admin/orders/detail', { id: orderId })
    await admin.post('/admin/orders/start', { orderId, expectedAssignment: { status: ready.status, stateAt: ready.stateAt, ids: [boosterId] } })
    expect((await booster.get('/admin/booster/order', { id: orderId })).gameId).toBe('game-8475')
    const changed = await customer.post('/orders/team-code', { orderId, version: (await customer.get('/orders/detail', { id: orderId })).version, teamCode: 'mp-code-551' })
    expect(changed.teamCode).toBe('mp-code-551')
    const submitted = await booster.post('/admin/booster/report', { orderId, text: '已完成，附结算截图', images: [png] })
    expect(submitted.status).toBe('confirming')
    const file = submitted.reports[0].images[0]
    await admin.post('/admin/orders/confirm', { orderId })
    expect((await customer.get('/orders/detail', { id: orderId })).status).toBe('completed')

    // 报单截图：小程序带令牌下载，只有这单的打手和顾客拿得到；别处引用一律拿不到。
    const image = async (api) => (await api.file(file)).status
    expect(await image(booster)).toBe(200)
    expect(await image(customer)).toBe(200)
    expect(await image(stranger)).toBe(404)
    expect(await image(shop.mp())).toBe(404)
    expect(await image(admin)).toBe(200)
    const signIn = await fetch(shop.origin + '/api/admin/login', {
      method: 'POST', headers: { Origin: shop.origin, 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'owner', password: ownerPassword }),
    })
    const Cookie = signIn.headers.get('set-cookie').split(';')[0]
    expect((await fetch(shop.origin + file, { headers: { Cookie } })).status).toBe(200)
    // 即使带着管理员的 Cookie，从别的网站引用也按未登录处理。
    for (const headers of [{ 'Sec-Fetch-Site': 'cross-site' }, { Cookie, 'Sec-Fetch-Site': 'cross-site' }, { Cookie, Origin: 'https://example.org' }]) {
      const hotlink = await fetch(shop.origin + file, { headers })
      expect(hotlink.status).toBe(404)
      expect(hotlink.headers.get('cross-origin-resource-policy')).toBe('same-origin')
    }
    expect((await (await booster.file(file)).arrayBuffer()).byteLength).toBeGreaterThan(16)

    const logs = (await admin.get('/admin/audit', { size: 100 })).list
    expect(logs.find((l) => l.action === 'mp:POST /admin/booster/accept'))
      .toMatchObject({ label: '小程序 · 打手接单', username: 'player_a', outcome: 200, target: orderId })
    expect(logs.find((l) => l.action === 'mp:POST /orders/team-code')).toMatchObject({ label: '小程序 · 买家修改组队码', outcome: 200, target: orderId })
    expect(logs.find((l) => l.action === 'mp:POST /mp/bind/buyer' && l.outcome === 200)).toMatchObject({ label: '小程序 · 顾客绑定微信', target: userId })
    expect(JSON.stringify(logs)).not.toContain(first)
    expect(logs.find((l) => l.action === 'POST /admin/mp/settings')).toMatchObject({ label: '修改小程序开关', username: 'owner' })
    const found = (await admin.get('/admin/audit', { keyword: '打手报单' })).list
    expect(found.map((l) => l.action)).toContain('mp:POST /admin/booster/report')

    // 关掉开关立即生效，绑定还在；再打开就能继续用。
    await admin.post('/admin/mp/settings', { booster: false, buyer: false })
    expect((await booster.request('/admin/booster/workbench')).code).toBe(403)
    expect((await customer.request('/orders/counts')).code).toBe(403)
    expect(await image(booster)).toBe(404)
    expect(await booster.login('lin')).toMatchObject({ open: { buyer: false, booster: false }, bound: { staff: true }, staff: null })
    await admin.post('/admin/mp/settings', { booster: true })
    expect((await booster.get('/admin/me')).id).toBe(boosterId)
  } finally { await shop.close() }
}, 30000)

it('商品图、头像等公开图片可以被别处引用，其余接口和页面仍然只认本站', async () => {
  const shop = await localShop()
  try {
    const buyer = shop.client()
    const password = randomUUID()
    await buyer.post('/auth/register', { username: 'buyer_a', password, confirmPassword: password })
    const { avatar } = await buyer.post('/user/profile', { nickname: '访客甲', avatar: png })
    expect(avatar).toMatch(/^\/api\/files\//)
    const outside = [{ 'Sec-Fetch-Site': 'cross-site' }, { 'Sec-Fetch-Site': 'same-site' }, { Origin: 'https://servicewechat.com' }, { Origin: 'null' }]
    for (const headers of outside) {
      const res = await fetch(shop.origin + avatar, { headers })
      expect(res.status, JSON.stringify(headers)).toBe(200)
      expect(res.headers.get('content-type')).toBe('image/png')
      expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
      // 没有构建前端时这个文件不存在，但不会因为来源被拒。
      const still = await fetch(shop.origin + '/products/df-top/01.webp', { headers })
      expect(still.status).not.toBe(403)
      expect(still.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
      for (const path of ['/api/shop/info', '/api/goods/feed', '/assets/index.js', '/index.html', '/api/files']) {
        const denied = await fetch(shop.origin + path, { headers })
        expect(denied.status, path).toBe(403)
        expect(denied.headers.get('cross-origin-resource-policy')).toBe('same-origin')
      }
    }
    const post = await fetch(shop.origin + avatar, { method: 'POST', headers: { 'Content-Type': 'application/json', 'Sec-Fetch-Site': 'cross-site' }, body: '{}' })
    expect(post.status).toBe(403)
  } finally { await shop.close() }
}, 30000)

// 打手接口是按「打手角色能用的后台接口」自动对小程序开放的。这里把结果固定下来：
// 以后给打手新增后台接口时这个测试会失败，提醒先确认它是否也该在小程序里可用，再更新清单。
it('小程序能调用的接口是一份固定清单', async () => {
  const shop = await localShop({ wechat: fakeWechat() })
  try {
    const admin = shop.client()
    const password = randomUUID()
    await admin.post('/admin/setup', { username: 'owner', name: '店主', password, confirmPassword: password })
    await admin.post('/admin/mp/settings', { buyer: true, booster: true })
    const guest = shop.mp()
    await guest.login('anyone')
    const reachable = []
    for (const key of shop.routes) {
      const [method, path] = key.split(' ')
      if (path.startsWith('/mp/')) continue
      const result = await guest.request(path, method === 'POST' ? { method, body: {} } : undefined)
      const blocked = (result.code === 403 && result.message === UNSUPPORTED.message) || (result.code === 404 && result.message === '接口不存在')
      if (!blocked) reachable.push(key)
    }
    const staff = reachable.filter((key) => key.includes(' /admin/')).sort()
    expect(staff).toEqual([
      'GET /admin/booster/hall', 'GET /admin/booster/order', 'GET /admin/booster/orders', 'GET /admin/booster/partner',
      'GET /admin/booster/workbench', 'GET /admin/games', 'GET /admin/me',
      'POST /admin/booster/accept', 'POST /admin/booster/decline', 'POST /admin/booster/give-up',
      'POST /admin/booster/hall/apply', 'POST /admin/booster/hall/withdraw',
      'POST /admin/booster/partner/cancel', 'POST /admin/booster/partner/invite', 'POST /admin/booster/partner/respond', 'POST /admin/booster/partner/unbind',
      'POST /admin/booster/report', 'POST /admin/me/password', 'POST /admin/me/profile', 'POST /admin/me/status',
    ])
    expect(reachable.filter((key) => !staff.includes(key)).sort()).toEqual([
      'GET /orders/counts', 'GET /orders/detail', 'GET /orders/list', 'GET /shop/info', 'GET /user/profile', 'GET /user/vip-family',
      'POST /orders/cancel', 'POST /orders/refund', 'POST /orders/refund-cancel', 'POST /orders/team-code', 'POST /user/profile', 'POST /user/vip-family',
    ])
  } finally { await shop.close() }
}, 30000)
