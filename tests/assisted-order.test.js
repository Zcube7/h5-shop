import { randomUUID } from 'node:crypto'
import { afterEach, expect, it } from 'vitest'
import { servicePrice } from '../src/constants/vip.js'
import { localShop } from './local-helpers.js'

const create = '/admin/orders/create'
const credentials = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}
const key = () => ({ 'Idempotency-Key': randomUUID() })
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

// 只回应发卡片的假 KOOK，用来确认代客下单也会进入新预约卡片队列。
function fakeKook() {
  const cards = []
  const json = (body) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } })
  async function fetch(url, init = {}) {
    const path = new URL(url).pathname.replace('/api/v3', '')
    if (path === '/gateway/index') return json({ code: 0, data: { url: 'wss://gateway.test/ws' } })
    if (path === '/message/create') cards.push(JSON.parse(init.body))
    return json({ code: 0, data: { msg_id: 'm-' + cards.length } })
  }
  class WebSocket {
    send() {}
    close() { this.onclose?.() }
  }
  return { cards, fetch, WebSocket }
}

let shop
afterEach(async () => {
  await shop?.close()
  shop = null
})

async function setup() {
  const kook = fakeKook()
  shop = await localShop({ kook: { env: { SHOP_KOOK_TOKEN: 'test-token-0123456789' }, fetch: kook.fetch, WebSocket: kook.WebSocket } })
  const admin = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '管理员' })
  async function employee(username, name, role) {
    const password = randomUUID()
    const api = shop.client()
    const { id } = await admin.post('/admin/staff/save', { username, name, role, password, games: ['df-top'] })
    await api.post('/admin/login', { username, password })
    await api.post('/admin/me/password', { oldPassword: password, newPassword: randomUUID() })
    if (role === 'booster') await api.post('/admin/me/status', { online: true })
    return { ...api, id, name }
  }
  const cs = await employee('support', '客服甲', 'cs')
  const a = await employee('player_a', '小林', 'booster')
  await admin.post('/admin/settings', { kook: { enabled: true, csChannelId: '9001', boosterChannelId: '9002' } })
  return { kook, admin, cs, a }
}

// 实付单价和页面一样按 servicePrice 算（会员折扣、小窝价）。
async function offer(cs, customerId) {
  const quote = await cs.get('/admin/assisted/quote', { goodsId: 'top-02', ...(customerId && { customerId }) })
  const o = quote.options.find((x) => x.id === 'p11')
  return { ...o, price: servicePrice(o).price }
}

it('客服在名册里选顾客代客下单：沿用建档时的编号，等级保底生效，订单进派单台并发新预约卡片', async () => {
  const { kook, admin, cs, a } = await setup()
  const { id: customerId } = await admin.post('/admin/customers/save', { kookName: '顾客甲', kookTag: '𝒗3 ⋆ 玩小帅', vipFloor: 3, note: '只给管理员看的备注' })

  const found = await cs.get('/admin/assisted/customers', { keyword: '顾客' })
  expect(found.list).toEqual([{ id: customerId, kookName: '顾客甲', kookTag: '𝒗3 ⋆ 玩小帅', kookId: '', vipFloor: 3, vipName: 'VIP3', linked: true, userId: '20001' }])
  expect((await cs.get('/admin/assisted/goods')).flatMap((c) => c.goods.map((g) => g.id))).toContain('top-02')
  const quote = await cs.get('/admin/assisted/quote', { goodsId: 'top-02', customerId })
  expect(quote.vip.level).toBe(3)
  expect(quote.boosters.map((b) => b.id)).toContain(a.id)

  const p11 = await offer(cs, customerId)
  const input = { customerId, goodsId: 'top-02', optionId: 'p11', quantity: 1, expectedAmount: p11.price, form: ['PC 国服'], gameId: 'game-1', teamCode: 'team-1' }
  // 打手不能代客下单，名册接口对客服也只开放查找。
  expect((await a.request(create, { method: 'POST', body: input, headers: key() })).code).toBe(403)
  expect((await cs.request('/admin/customers/list')).code).toBe(403)

  const k = key()
  const [order, retry] = await Promise.all([cs.post(create, input, k), cs.post(create, input, k)])
  expect(retry.id).toBe(order.id)
  expect(order.customer).toMatchObject({ id: customerId, linked: true })

  const detail = await cs.get('/admin/orders/detail', { id: order.id })
  expect(detail).toMatchObject({
    status: 'dispatching', contactType: 'kook', contact: '顾客甲', gameId: 'game-1', teamCode: 'team-1',
    assistedBy: { name: '客服甲' }, amount: p11.price,
  })
  expect(detail.buyer.nickname).toBe('顾客甲')
  expect(detail.events[0]).toMatchObject({ text: '客服代客下单', by: '客服 客服甲' })

  const roster = (await admin.get('/admin/customers/list')).list[0]
  expect(roster.userId).toBe(detail.buyer.id)
  const user = (await admin.get('/admin/users/detail', { id: detail.buyer.id }))
  expect(user).toMatchObject({ vip: { level: 3 }, managed: true })

  // 第二单复用同一个代管账号；代管账号不能登录商城。
  const second = await cs.post(create, { ...input, expectedAmount: (await offer(cs, customerId)).price }, key())
  expect((await cs.get('/admin/orders/detail', { id: second.id })).buyer.id).toBe(detail.buyer.id)
  const row = shop.db.sql.prepare('SELECT username,password_hash FROM users WHERE id=?').get(detail.buyer.id)
  expect(row.username).toBe('kook-' + customerId)
  const login = await shop.client().request('/auth/login', { method: 'POST', body: { username: row.username, password: 'managed!' } })
  expect(login.code).not.toBe(0)

  // 新预约卡片照常排队发出，卡片里没有联系方式和游戏资料。
  for (let i = 0; i < 200 && kook.cards.length < 2; i++) await wait(10)
  expect(kook.cards.length).toBeGreaterThanOrEqual(2)
  const text = JSON.stringify(kook.cards)
  expect(text).toContain(order.id)
  for (const secret of ['顾客甲', 'game-1', 'team-1']) expect(text).not.toContain(secret)

  const log = await admin.get('/admin/audit', { keyword: '客服代客下单' })
  expect(log.list[0]).toMatchObject({ label: '客服代客下单', outcome: 200, target: second.id })
})

it('名册里没有的顾客：填 KOOK 昵称会一起加进名册；已关联真实买家的名册直接记在该买家名下', async () => {
  const { admin, cs } = await setup()
  const p11 = await offer(cs)
  const base = { goodsId: 'top-02', optionId: 'p11', quantity: 1, expectedAmount: p11.price, form: ['PC 国服'], gameId: 'g', teamCode: 't' }

  const fresh = await cs.post(create, { ...base, kookName: '新顾客乙', contactType: 'wechat', contact: 'wx-123' }, key())
  expect(fresh.customer).toMatchObject({ kookName: '新顾客乙', vipFloor: 0, linked: true })
  const added = (await admin.get('/admin/customers/list', { keyword: '新顾客乙' })).list[0]
  expect(added).toMatchObject({ source: '代客下单', vipFloor: 0 })
  expect((await cs.get('/admin/orders/detail', { id: fresh.id })).contactType).toBe('wechat')

  // 已在商城注册并关联名册的顾客，订单记在本人账号下，本人能在商城看到。
  const buyer = shop.client()
  const me = await buyer.post('/auth/register', credentials('buyer_c'))
  const { id: rosterId, userId: fromUserId, updatedAt } = await admin.post('/admin/customers/save', { kookName: '老顾客丙', vipFloor: 2 })
  await admin.post('/admin/customers/link', { id: rosterId, userId: me.id, fromUserId, updatedAt })
  const linked = await cs.post(create, { ...base, customerId: rosterId, expectedAmount: (await offer(cs, rosterId)).price }, key())
  expect((await buyer.get('/orders/detail', { id: linked.id })).id).toBe(linked.id)

  for (const [body, code] of [
    [{ ...base }, 400],
    [{ ...base, kookName: '新顾客丁', contactType: 'line', contact: 'x' }, 400],
    [{ ...base, kookName: '新顾客丁', teamCode: '' }, 400],
    [{ ...base, customerId: 999 }, 404],
    [{ ...base, kookName: '新顾客丁', expectedAmount: p11.price + 1 }, 409],
  ]) expect((await cs.request(create, { method: 'POST', body, headers: key() })).code).toBe(code)
  // 校验失败时不留下半截名册。
  expect((await admin.get('/admin/customers/list', { keyword: '新顾客丁' })).list).toEqual([])
})

it('买家在商城下单时不能选 KOOK 作为联系方式', async () => {
  const { cs } = await setup()
  const buyer = shop.client()
  await buyer.post('/auth/register', credentials('buyer_d'))
  const p11 = await offer(cs)
  const result = await buyer.request('/orders/create', {
    method: 'POST', headers: key(),
    body: { goodsId: 'top-02', optionId: 'p11', quantity: 1, expectedAmount: p11.price, form: ['PC 国服'], contactType: 'kook', contact: 'x', gameId: 'g', teamCode: 't' },
  })
  expect(result).toMatchObject({ code: 400, message: '请选择 QQ 或微信' })
})

// —— 代客下单上线前的四项修正 ——
async function placeFor(cs, admin, kookName, extra = {}) {
  const p11 = await offer(cs)
  return cs.post(create, {
    kookName, goodsId: 'top-02', optionId: 'p11', quantity: 1, expectedAmount: p11.price, form: ['PC 国服'], gameId: 'g', teamCode: 't', ...extra,
  }, key())
}
// 派给打手 a → 接单 → 开始服务，返回最新详情。
async function serveBy(cs, a, id) {
  const fresh = await cs.get('/admin/orders/detail', { id })
  await cs.post('/admin/orders/dispatch', { orderId: id, version: fresh.version, boosterIds: [a.id] })
  const assigned = await a.get('/admin/booster/order', { id })
  await a.post('/admin/booster/accept', { orderId: id, version: assigned.version })
  const ready = await cs.get('/admin/orders/detail', { id })
  await cs.post('/admin/orders/start', { orderId: id, expectedAssignment: { status: ready.status, stateAt: ready.stateAt, ids: [a.id] } })
  return cs.get('/admin/orders/detail', { id })
}

it('客服代登记售后：只限服务开始过的陪玩单，商城关闭也能登记，之后照常审核', async () => {
  const { admin, cs, a } = await setup()
  await admin.post('/admin/settings', { shopOpen: false, refundEnabled: false })
  const { id } = await placeFor(cs, admin, '售后顾客')
  const before = await cs.get('/admin/orders/detail', { id })
  expect(before.actions).not.toContain('aftersale')
  expect((await cs.request('/admin/orders/aftersale', { method: 'POST', body: { orderId: id, reason: '不想要了' } })))
    .toMatchObject({ code: 409, message: '服务还没开始，请先撤回派单再取消订单' })

  const serving = await serveBy(cs, a, id)
  expect(serving.status).toBe('serving')
  expect(serving.actions).toContain('aftersale')
  expect((await cs.request('/admin/orders/aftersale', { method: 'POST', body: { orderId: id, reason: '' } })).code).toBe(400)
  expect((await a.request('/admin/orders/aftersale', { method: 'POST', body: { orderId: id, reason: '打手自己申请' } })).code).toBe(403)

  // “允许申请售后”关着、商城也关着，客服照样能替顾客登记。
  const refunding = await cs.post('/admin/orders/aftersale', { orderId: id, reason: '顾客在 KOOK 反馈打手中途离开', version: serving.version })
  expect(refunding).toMatchObject({ status: 'refunding', refundFrom: 'serving', refundReason: '顾客在 KOOK 反馈打手中途离开' })
  expect(refunding.actions).toContain('review')
  expect(refunding.events.at(-1)).toMatchObject({ text: '客服代登记售后：顾客在 KOOK 反馈打手中途离开', by: '客服 客服甲' })
  expect((await a.get('/admin/booster/order', { id })).paused).toBe(true)

  const done = await cs.post('/admin/orders/review', { orderId: id, approve: true })
  expect(done.status).toBe('refunded')
  const log = await admin.get('/admin/audit', { keyword: '客服代登记售后' })
  expect(log.list[0]).toMatchObject({ label: '客服代登记售后', outcome: 200, target: id })
})

it('代客下单的备注存为后台备注：买家和打手都看不到；同一请求编号重试不会重复建单', async () => {
  const { admin, cs, a } = await setup()
  const buyer = shop.client()
  const me = await buyer.post('/auth/register', credentials('buyer_e'))
  const { id: rosterId, userId: fromUserId, updatedAt } = await admin.post('/admin/customers/save', { kookName: '已注册顾客', vipFloor: 0 })
  await admin.post('/admin/customers/link', { id: rosterId, userId: me.id, fromUserId, updatedAt })
  const p11 = await offer(cs, rosterId)
  const input = { customerId: rosterId, goodsId: 'top-02', optionId: 'p11', quantity: 1, expectedAmount: p11.price, form: ['PC 国服'], gameId: 'g', teamCode: 't', adminRemark: '顾客要求晚上 10 点后开局' }

  // 网络中断后原样重试：同一个编号只建一张单；编号相同但内容变了，拒绝。
  const k = key()
  const first = await cs.post(create, input, k)
  const retry = await cs.post(create, input, k)
  expect(retry.id).toBe(first.id)
  expect((await cs.request(create, { method: 'POST', body: { ...input, gameId: 'other' }, headers: k })).code).toBe(409)
  expect(shop.db.load('orders').filter((o) => o.userId === me.id)).toHaveLength(1)

  const staff = await cs.get('/admin/orders/detail', { id: first.id })
  expect(staff).toMatchObject({ adminRemark: '顾客要求晚上 10 点后开局', remark: '' })
  const mine = await buyer.get('/orders/detail', { id: first.id })
  expect(mine.remark).toBe('')
  expect(JSON.stringify(mine)).not.toContain('晚上 10 点')
  await serveBy(cs, a, first.id)
  expect(JSON.stringify(await a.get('/admin/booster/order', { id: first.id }))).not.toContain('晚上 10 点')
  expect((await cs.request(create, { method: 'POST', body: { ...input, adminRemark: '长'.repeat(201) }, headers: key() })).code).toBe(400)
})

it('订单导出：只有计入收入的单才有打手分成，按人拆开；取消、退款、进行中的单分成为 0', async () => {
  const { admin, cs, a } = await setup()
  const cancelled = await placeFor(cs, admin, '取消顾客')
  await cs.post('/admin/orders/cancel', { orderId: cancelled.id, reason: '顾客不要了' })

  const completed = await placeFor(cs, admin, '完成顾客')
  await serveBy(cs, a, completed.id)
  await a.post('/admin/booster/report', { orderId: completed.id, text: '已完成', images: [] })
  await admin.post('/admin/orders/confirm', { orderId: completed.id })

  const refunded = await placeFor(cs, admin, '退款顾客')
  await serveBy(cs, a, refunded.id)
  await cs.post('/admin/orders/aftersale', { orderId: refunded.id, reason: '中途离开' })
  await cs.post('/admin/orders/review', { orderId: refunded.id, approve: true })

  const serving = await placeFor(cs, admin, '进行中顾客')
  await serveBy(cs, a, serving.id)

  const csv = await cs.get('/admin/orders/export')
  expect(csv.count).toBe(4)
  const lines = csv.text.replace(/^\uFEFF/, '').trim().split(/\r?\n/)
  const head = lines[0].split(',')
  expect(head).toEqual(expect.arrayContaining(['订单金额', '计入打手收入', '打手分成合计', '每人分成']))
  expect(head).not.toContain('实付')
  const col = (name) => head.indexOf(name)
  const row = (id) => lines.find((l) => l.startsWith(id)).split(',')
  const detail = await cs.get('/admin/orders/detail', { id: completed.id })
  const share = Math.round(detail.amount * detail.ratio / 100)
  const money = (cents) => (cents / 100).toFixed(2)
  expect([row(completed.id)[col('计入打手收入')], row(completed.id)[col('打手分成合计')], row(completed.id)[col('每人分成')]])
    .toEqual(['是', money(share), `小林 ${money(share)}`])
  for (const o of [cancelled, refunded, serving]) {
    expect([row(o.id)[col('计入打手收入')], row(o.id)[col('打手分成合计')], row(o.id)[col('每人分成')]]).toEqual(['否', '0.00', ''])
  }
})
