import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { renderCard } from '../server/kook-cards.mjs'
import { createGateway } from '../server/kook-gateway.mjs'
import { localShop } from './local-helpers.js'

const CS_CHANNEL = '9001'
const BOOSTER_CHANNEL = '9002'
const WORKBENCH = '/admin/kook/workbench'
const publish = (client, options = {}) => client.request(WORKBENCH, {
  method: 'POST', body: { channelId: BOOSTER_CHANNEL, replace: false, ...options },
})
const credentials = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(check, what = '条件') {
  for (let i = 0; i < 200; i++) {
    const value = await check()
    if (value) return value
    await wait(10)
  }
  throw new Error('等待超时：' + what)
}

// 假的 KOOK：记录每次调用，按需返回限流或鉴权错误。
function fakeKook() {
  const calls = []
  const sockets = []
  const failures = []
  const json = (body, init) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init })
  async function fetch(url, init = {}) {
    const path = new URL(url).pathname.replace('/api/v3', '')
    if (path === '/gateway/index') return json({ code: 0, data: { url: 'wss://gateway.test/ws' } })
    const body = JSON.parse(init.body)
    calls.push({ path, body, auth: init.headers.Authorization })
    const fail = failures.shift()
    if (fail) return fail(json)
    if (path === '/message/create' || path === '/direct-message/create') return json({ code: 0, data: { msg_id: 'm-' + calls.length } })
    return json({ code: 0, data: {} })
  }
  class WebSocket {
    constructor(url) {
      this.url = url
      this.sent = []
      sockets.push(this)
    }
    send(data) { this.sent.push(JSON.parse(data)) }
    close() { this.closed = true; this.onclose?.() }
    emit(msg) { this.onmessage?.({ data: JSON.stringify(msg) }) }
  }
  return { calls, sockets, failures, fetch, WebSocket }
}

let shop
afterEach(async () => {
  await shop?.close()
  shop = null
})

async function setup({ token = 'test-token-0123456789' } = {}) {
  const kook = fakeKook()
  shop = await localShop({ kook: { env: token ? { SHOP_KOOK_TOKEN: token } : {}, fetch: kook.fetch, WebSocket: kook.WebSocket } })
  const admin = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '管理员' })
  async function employee(username, name, role, kookId, { changePassword = true } = {}) {
    const password = randomUUID()
    const api = shop.client()
    const { id } = await admin.post('/admin/staff/save', { username, name, role, password, games: ['df-top'] })
    await api.post('/admin/login', { username, password })
    if (changePassword) await api.post('/admin/me/password', { oldPassword: password, newPassword: randomUUID() })
    if (role === 'booster' && changePassword) await api.post('/admin/me/status', { online: true })
    if (kookId) await admin.post('/admin/staff/kook', { id, kookId })
    return { ...api, id, name }
  }
  const cs = await employee('support', '客服', 'cs', '2001')
  const a = await employee('player_a', '小林', 'booster', '1001')
  const b = await employee('player_b', '小江', 'booster', '1002')
  const buyer = shop.client()
  await buyer.post('/auth/register', credentials('buyer_a'))
  await admin.post('/admin/settings', { kook: { enabled: true, csChannelId: CS_CHANNEL, boosterChannelId: BOOSTER_CHANNEL } })
  const info = { contactType: 'qq', contact: 'contact-2736', gameId: 'game-8475', teamCode: 'team-6832' }
  async function order(preferredBoosterIds = []) {
    const detail = await buyer.get('/goods/detail', { id: 'top-02' })
    const offer = detail.options.find((o) => o.id === 'p11')
    return buyer.post('/orders/create', {
      goodsId: detail.id, optionId: offer.id, quantity: 1, expectedAmount: offer.price,
      form: ['PC 国服'], preferredBoosterIds, remark: '买家留言-秘密', ...info,
    })
  }
  const sql = () => shop.db.sql
  const cards = (orderId) => sql().prepare('SELECT * FROM kook_cards WHERE order_id=? ORDER BY sent_at,rowid').all(orderId)
  const settled = () => until(() => !sql().prepare("SELECT 1 FROM kook_outbox WHERE status='queued'").get(), '队列发完')
  const socket = async () => {
    const ws = await until(() => kook.sockets.at(-1), '网关连接')
    if (!ws.online) {
      ws.emit({ s: 1, d: { code: 0, session_id: 's' } })
      ws.online = true
    }
    return ws
  }
  let seq = 0
  function emitClick(ws, msgId, userId, value, target = '', eventId = randomUUID()) {
    ws.emit({ s: 0, sn: ++seq, d: { channel_type: 'PERSON', type: 255, msg_id: eventId, extra: { type: 'message_btn_click', body: { msg_id: msgId, user_id: userId, value, target_id: target } } } })
    return eventId
  }
  async function click(msgId, userId, value, target) {
    const ws = await socket()
    const before = kook.calls.length
    const eventId = emitClick(ws, msgId, userId, value, target)
    const reply = await until(() => kook.calls.slice(before).find((c) => c.body.temp_target_id === userId), '点击回复')
    return { reply: reply.body.content, eventId, ws }
  }
  return { kook, admin, cs, a, b, buyer, info, order, cards, settled, click, emitClick, sql, socket }
}

describe('KOOK 派单机器人', () => {
  it('新预约、开放报名、派单各发一张卡片，订单变化后更新原卡片，卡片不含买家资料', async () => {
    const t = await setup()
    const o = await t.order()
    await t.settled()
    let [created] = t.cards(o.id)
    expect(created).toMatchObject({ kind: 'created', channel_id: CS_CHANNEL, closed: 0 })
    const first = t.kook.calls.find((c) => c.path === '/message/create' && c.body.target_id === CS_CHANNEL)
    expect(first.auth).toBe('Bot test-token-0123456789')
    expect(first.body.type).toBe(10)
    expect(first.body.content).toContain(`release:${o.id}:1:${o.amount}`)
    expect(first.body.content).toContain(`release:${o.id}:2:${o.amount}`)

    await t.cs.post('/admin/orders/release', { orderId: o.id, size: 2, expectedAmount: o.amount })
    await t.settled()
    const released = t.cards(o.id).find((c) => c.kind === 'released')
    expect(released).toMatchObject({ channel_id: BOOSTER_CHANNEL, closed: 0 })
    const hall = t.kook.calls.find((c) => c.path === '/message/create' && c.body.target_id === BOOSTER_CHANNEL).body.content
    expect(hall).toContain('(met)all(met)')
    expect(hall).toContain(`apply:${o.id}`)
    expect(hall).toContain(`pair:${o.id}`)
    created = t.cards(o.id).find((c) => c.kind === 'created')
    expect(created.closed).toBe(1)
    expect(t.kook.calls.some((c) => c.path === '/message/update' && c.body.msg_id === created.msg_id)).toBe(true)

    const latest = await t.cs.get('/admin/orders/detail', { id: o.id })
    await t.cs.post('/admin/orders/dispatch', { orderId: o.id, version: latest.version, boosterIds: [t.a.id] })
    await t.settled()
    const dispatched = t.cards(o.id).find((c) => c.kind === 'dispatched')
    const card = t.kook.calls.find((c) => c.path === '/message/create' && c.body.content.includes('accept:' + o.id)).body.content
    expect(card).toContain('(met)1001(met)')
    expect(card).toContain(`decline:${o.id}:0`)
    expect(dispatched.closed).toBe(0)
    expect(t.cards(o.id).find((c) => c.kind === 'released').closed).toBe(1)

    for (const { body } of t.kook.calls) {
      const text = JSON.stringify(body)
      for (const secret of [t.info.contact, t.info.gameId, t.info.teamCode, '买家留言-秘密', 'PC 国服']) expect(text).not.toContain(secret)
    }
    expect(t.sql().prepare("SELECT count(*) AS n FROM kook_outbox WHERE status='failed'").get().n).toBe(0)
  })

  it('卡片按钮按绑定账号执行报名、撤回、开放报名、接单和拒单，结果与网页一致并记入日志', async () => {
    const t = await setup()
    const o = await t.order()
    await t.settled()
    const created = t.cards(o.id)[0]

    // 打手不能点客服卡片上的开放报名；客服可以。
    expect((await t.click(created.msg_id, '1001', `release:${o.id}:2:${o.amount}`)).reply).toMatch(/权限/)
    expect((await t.click(created.msg_id, '2001', `release:${o.id}:2:${o.amount}`)).reply).toBe('已开放 2 人报名')
    await t.settled()
    const released = t.cards(o.id).find((c) => c.kind === 'released')

    const applied = await t.click(released.msg_id, '1001', `apply:${o.id}`)
    expect(applied.reply).toMatch(/报名成功/)
    const view = await t.a.get('/admin/booster/hall', { orderId: o.id })
    expect(view.orders[0].mine).toBe('solo')
    // 同一个事件重复送达只执行一次，不再回复。
    const replies = t.kook.calls.length
    applied.ws.emit({ s: 0, sn: 99, d: { type: 255, msg_id: applied.eventId, extra: { type: 'message_btn_click', body: { msg_id: released.msg_id, user_id: '1001', value: `apply:${o.id}` } } } })
    await wait(50)
    expect(t.kook.calls.length).toBe(replies)
    expect((await t.click(released.msg_id, '1001', `apply:${o.id}`)).reply).toBe('你已报名此单')
    expect((await t.click(released.msg_id, '1001', `withdraw:${o.id}`)).reply).toBe('已撤回报名')
    // 按钮不能用于其他卡片类型的操作。
    const ws = await t.socket()
    const before = t.kook.calls.length
    ws.emit({ s: 0, sn: 100, d: { type: 255, msg_id: 'evt-x', extra: { type: 'message_btn_click', body: { msg_id: released.msg_id, user_id: '1001', value: `accept:${o.id}` } } } })
    await wait(50)
    expect(t.kook.calls.length).toBe(before)

    const detail = await t.cs.get('/admin/orders/detail', { id: o.id })
    await t.cs.post('/admin/orders/dispatch', { orderId: o.id, version: detail.version, boosterIds: [t.a.id] })
    await t.settled()
    const dispatched = t.cards(o.id).find((c) => c.kind === 'dispatched')
    expect((await t.click(dispatched.msg_id, '1002', `accept:${o.id}`)).reply).not.toBe('已接单')
    expect((await t.click(dispatched.msg_id, '1001', `decline:${o.id}:0`)).reply).toMatch(/已拒单/)
    const back = await t.cs.get('/admin/orders/detail', { id: o.id })
    expect(back.status).toBe('dispatching')
    expect(back.events.some((e) => e.text === '拒单：时间冲突')).toBe(true)
    await t.settled()
    expect(t.cards(o.id).find((c) => c.kind === 'dispatched').closed).toBe(1)

    const again = await t.cs.get('/admin/orders/detail', { id: o.id })
    await t.cs.post('/admin/orders/dispatch', { orderId: o.id, version: again.version, boosterIds: [t.a.id] })
    await t.settled()
    const second = t.cards(o.id).filter((c) => c.kind === 'dispatched').at(-1)
    expect((await t.click(second.msg_id, '1001', `accept:${o.id}`)).reply).toBe('已接单')
    expect((await t.cs.get('/admin/orders/detail', { id: o.id })).status).toBe('awaitingStart')

    const log = await t.admin.get('/admin/audit', { keyword: 'KOOK' })
    const labels = log.list.map((e) => e.label)
    expect(labels).toEqual(expect.arrayContaining(['KOOK · 开放抢单报名', 'KOOK · 打手报名抢单', 'KOOK · 打手拒单', 'KOOK · 打手接单']))
    expect(log.list.find((e) => e.label === 'KOOK · 打手接单')).toMatchObject({ username: 'player_a', outcome: 200 })
  })

  it('每种卡片的最新一轮跟随订单状态，改派前的旧卡片保持原样且不显示新人选', async () => {
    const t = await setup()
    // 卡片最后一次的内容：有更新取最后一次更新，否则取发出时的内容（假 KOOK 的 msg_id 是第几次调用）。
    const latest = (msgId) => {
      const update = t.kook.calls.filter((c) => c.path === '/message/update' && c.body.msg_id === msgId).at(-1)
      return (update || t.kook.calls[Number(msgId.slice(2)) - 1]).body.content
    }
    const sections = (content) => JSON.parse(content)[0].modules.filter((m) => m.type === 'section').map((m) => m.text.content)
    const updates = (msgId) => t.kook.calls.filter((c) => c.path === '/message/update' && c.body.msg_id === msgId).length

    const o = await t.order()
    await t.cs.post('/admin/orders/release', { orderId: o.id, size: 1, expectedAmount: o.amount })
    let detail = await t.cs.get('/admin/orders/detail', { id: o.id })
    await t.cs.post('/admin/orders/dispatch', { orderId: o.id, version: detail.version, boosterIds: [t.a.id] })
    await t.settled()
    detail = await t.cs.get('/admin/orders/detail', { id: o.id })
    await t.cs.post('/admin/orders/dispatch', { orderId: o.id, version: detail.version, boosterIds: [t.b.id] })
    await t.settled()
    const [cs, hall, first, second] = t.cards(o.id)
    expect([cs.kind, hall.kind, first.kind, second.kind]).toEqual(['created', 'released', 'dispatched', 'dispatched'])

    // 改派后旧卡片只说明已改派，不出现新打手的名字。
    const old = latest(first.msg_id)
    expect(old).toContain('已改派')
    expect(old).not.toContain('小江')
    expect(old).not.toContain('accept:')
    expect(latest(second.msg_id)).toContain('(met)1002(met)')

    // 拒单退回后，派单卡片不留空白段落；报名重新开放，报名卡片恢复按钮。
    const firstUpdates = updates(first.msg_id)
    expect((await t.click(second.msg_id, '1002', `decline:${o.id}:1`)).reply).toMatch(/已拒单/)
    await t.settled()
    const back = latest(second.msg_id)
    expect(back).toContain('已退回待派单')
    expect(sections(back).every((text) => text.trim())).toBe(true)
    expect(latest(hall.msg_id)).toContain('apply:' + o.id)
    expect(t.cards(o.id).find((c) => c.msg_id === hall.msg_id).closed).toBe(0)

    // 取消后客服卡片和报名卡片都显示已取消，旧派单卡片不再改动。
    const secondUpdates = updates(second.msg_id)
    await t.cs.post('/admin/orders/cancel', { orderId: o.id, reason: '买家不需要了' })
    await t.settled()
    expect(latest(cs.msg_id)).toContain('已取消')
    expect(latest(cs.msg_id)).not.toContain('release:')
    expect(latest(hall.msg_id)).toContain('订单已取消')
    expect(latest(hall.msg_id)).not.toContain('apply:')
    expect(updates(first.msg_id)).toBe(firstUpdates)
    expect(updates(second.msg_id)).toBe(secondUpdates)
    expect(t.sql().prepare("SELECT count(*) AS n FROM kook_outbox WHERE status='failed'").get().n).toBe(0)
  })

  it('未绑定、需要改密或已停用的账号不能操作，未知卡片被忽略，关闭通知或换频道后按钮停用并提示', async () => {
    const t = await setup()
    const o = await t.order()
    await t.cs.post('/admin/orders/release', { orderId: o.id, size: 2, expectedAmount: o.amount })
    await t.settled()
    const released = t.cards(o.id).find((c) => c.kind === 'released')
    expect((await t.click(released.msg_id, '5555', `apply:${o.id}`)).reply).toMatch(/没有绑定/)

    const password = randomUUID()
    const { id } = await t.admin.post('/admin/staff/save', { username: 'player_c', name: '小周', role: 'booster', password, games: ['df-top'] })
    await t.admin.post('/admin/staff/kook', { id, kookId: '1003' })
    expect((await t.click(released.msg_id, '1003', `apply:${o.id}`)).reply).toMatch(/修改临时密码/)
    // 同一个 KOOK 账号不能绑定两名员工。
    expect((await t.admin.request('/admin/staff/kook', { method: 'POST', body: { id, kookId: '1001' } })).message).toMatch(/已绑定员工/)

    await t.admin.post('/admin/staff/status', { id: t.b.id, status: 'disabled' })
    expect((await t.click(released.msg_id, '1002', `apply:${o.id}`)).reply).toMatch(/停用|没有绑定/)

    const ws = await t.socket()
    const before = t.kook.calls.length
    ws.emit({ s: 0, sn: 50, d: { type: 255, msg_id: 'evt-unknown', extra: { type: 'message_btn_click', body: { msg_id: 'not-a-card', user_id: '1001', value: `apply:${o.id}` } } } })
    await wait(50)
    expect(t.kook.calls.slice(before).filter((c) => c.path === '/message/create')).toEqual([])
    // 关闭通知或更换频道后，旧卡片按钮停用，并告诉点击的人去网页处理。
    await t.admin.post('/admin/settings', { kook: { enabled: false } })
    expect((await t.click(released.msg_id, '1001', `apply:${o.id}`)).reply).toMatch(/已关闭 KOOK 通知/)
    await t.admin.post('/admin/settings', { kook: { enabled: true, boosterChannelId: '9999' } })
    expect((await t.click(released.msg_id, '1001', `apply:${o.id}`)).reply).toMatch(/不再使用/)
    expect((await t.a.get('/admin/booster/hall', { orderId: o.id })).orders[0].mine).toBe('')
  })

  it('限流后按 KOOK 的等待时间重试，令牌失效时暂停并可在后台重试', async () => {
    const t = await setup()
    t.kook.failures.push((json) => json({ code: 429 }, { status: 429, headers: { 'X-Rate-Limit-Reset': '1' } }))
    const o = await t.order()
    const row = await until(() => t.sql().prepare("SELECT * FROM kook_outbox WHERE order_id=? AND kind='created' AND attempts=1").get(o.id), '记录限流')
    expect(row.status).toBe('queued')
    expect(row.next_at).toBeGreaterThan(Date.now())

    t.sql().prepare('UPDATE kook_outbox SET next_at=0').run()
    t.kook.failures.push((json) => json({ code: 401, message: 'token invalid' }, { status: 401 }))
    shop.db.kook.kick()
    const status = await until(async () => {
      const s = await t.admin.get('/admin/kook/status')
      return s.paused && s
    }, '暂停')
    expect(status).toMatchObject({ tokenConfigured: true, enabled: true, queued: 1 })
    expect(JSON.stringify(status)).not.toContain('test-token')

    expect((await t.admin.post('/admin/kook/retry')).count).toBe(1)
    await t.settled()
    expect(t.cards(o.id)).toHaveLength(1)
    expect((await t.admin.get('/admin/kook/status')).paused).toBe('')
  })

  it('没有令牌时不排队、不连接；客服不能查看机器人状态', async () => {
    const t = await setup({ token: '' })
    expect(await publish(t.admin)).toMatchObject({ code: 409 })
    const o = await t.order()
    await wait(50)
    expect(t.sql().prepare('SELECT count(*) AS n FROM kook_outbox').get().n).toBe(0)
    expect(t.kook.sockets).toHaveLength(0)
    expect(await t.admin.get('/admin/kook/status')).toMatchObject({ tokenConfigured: false, gateway: 'off' })
    expect((await t.admin.request('/admin/kook/test', { method: 'POST', body: {} })).message).toMatch(/令牌/)
    expect((await t.cs.request('/admin/kook/status')).code).toBe(403)
    expect(o.status).toBe('dispatching')
  })

  it('网关断线后重新连接，收到 s=5 时重连，并按心跳发送最新序号', async () => {
    const t = await setup()
    const ws = await t.socket()
    ws.emit({ s: 0, sn: 7, d: { type: 9, content: '群聊内容' } })
    ws.emit({ s: 5, d: { code: 41008 } })
    expect(ws.closed).toBe(true)
    const next = await until(() => t.kook.sockets.length === 2 && t.kook.sockets[1], '重连', 4000)
    expect(next.url).toBe('wss://gateway.test/ws')
  }, 10000)

  it('断线重连是新会话，心跳序号从头计，不沿用旧连接的 sn', async () => {
    const kook = fakeKook()
    const pings = []
    // 只让重连等待立即执行；HELLO、PONG 超时不触发；心跳由测试手动发出。
    const timers = {
      setTimeout: (fn, ms) => (ms === 2000 ? setTimeout(fn, 0) : null),
      clearTimeout,
      setInterval: (fn) => pings.push(fn),
      clearInterval() {},
    }
    const quiet = { info() {}, warn() {}, error() {} }
    const gateway = createGateway({ token: 'test-token-0123456789', fetch: kook.fetch, WebSocket: kook.WebSocket, onClick() {}, timers, log: quiet })
    try {
      const first = await until(() => kook.sockets[0], '首次连接')
      first.emit({ s: 1, d: { code: 0 } })
      first.emit({ s: 0, sn: 42, d: { type: 9 } })
      pings.at(-1)()
      expect(first.sent.at(-1)).toEqual({ s: 2, sn: 42 })

      first.close()
      const second = await until(() => kook.sockets[1], '重新连接')
      second.emit({ s: 1, d: { code: 0 } })
      second.emit({ s: 0, sn: 1, d: { type: 9 } })
      pings.at(-1)()
      expect(second.sent.at(-1)).toEqual({ s: 2, sn: 1 })
    } finally {
      gateway.close()
    }
  })
})

describe('KOOK 打手频道共用工作台', () => {
  const board = '/admin/booster/workbench'
  const state = async t => (await t.admin.get('/admin/kook/status')).workbench
  const deny = json => json({ code: 403, message: '权限不足' }, { status: 403 })
  const post = async (t, options) => {
    const response = await publish(t.admin, options)
    expect(response.code, response.message).toBe(0)
    return response.data
  }

  // 点击产生的唯一外发消息必须是原频道里对本人的临时纯文本，连失败提示也不例外。
  async function tap(t, action, user = '1001', msgId = 'm-1', target = '') {
    const before = t.kook.calls.length
    const { reply } = await t.click(msgId, user, 'desk:' + action, target)
    expect(t.kook.calls.slice(before)).toMatchObject([{
      path: '/message/create', body: { type: 1, target_id: BOOSTER_CHANNEL, temp_target_id: user, content: expect.any(String) },
    }])
    return reply
  }

  it('仅管理员可向已启用的打手频道发布，首次建卡并置顶，再次更新原卡，补发后旧卡失效', async () => {
    const t = await setup()
    expect(await state(t)).toBeNull()
    for (const other of [t.cs, t.a, t.buyer, shop.client()]) expect([401, 403]).toContain((await publish(other)).code)
    expect((await publish(t.admin, { channelId: CS_CHANNEL })).code).toBe(409)
    await t.admin.post('/admin/settings', { kook: { enabled: false } })
    expect((await publish(t.admin)).code).toBe(409)
    expect(t.kook.calls).toEqual([])
    await t.admin.post('/admin/settings', { kook: { enabled: true } })

    const first = await post(t)
    expect(first).toMatchObject({ created: true, channelId: BOOSTER_CHANNEL, publishedAt: expect.any(Number), pinned: true })
    expect(await state(t)).toEqual({ channelId: BOOSTER_CHANNEL, publishedAt: first.publishedAt, pinned: true })
    expect(t.kook.calls).toMatchObject([
      { path: '/message/create', body: { type: 10, target_id: BOOSTER_CHANNEL } },
      { path: '/message/pin', body: { target_id: BOOSTER_CHANNEL, msg_id: 'm-1' } },
    ])
    const card = t.kook.calls[0].body
    expect(card).not.toHaveProperty('temp_target_id')
    expect(card.content).not.toMatch(/小林|小江|player_[ab]|1001|1002|¥|尾号|私信/)
    const buttons = JSON.parse(card.content)[0].modules.filter(m => m.type === 'action-group').flatMap(m => m.elements)
    expect(buttons.map(b => b.text.content)).toEqual(['开始接单', '暂时休息', '下班', '查看我的订单', '查看今日收入', '查看本月业绩', '我的固排'])
    expect(buttons.map(b => b.value)).toEqual(['desk:on', 'desk:break', 'desk:off', 'desk:orders', 'desk:today', 'desk:month', 'desk:partner'])
    expect(buttons.every(b => b.click === 'return-val')).toBe(true)

    expect(await post(t)).toMatchObject({ created: false, channelId: BOOSTER_CHANNEL })
    expect(t.kook.calls[2]).toMatchObject({ path: '/message/update', body: { msg_id: 'm-1' } })
    expect(t.kook.calls.filter(c => c.path === '/message/create')).toHaveLength(1)
    expect(await post(t, { replace: true })).toMatchObject({ created: true, pinned: true })
    const next = t.kook.calls.filter(c => c.path === '/message/pin').at(-1).body.msg_id
    expect(next).not.toBe('m-1')
    const before = t.kook.calls.length
    t.emitClick(await t.socket(), 'm-1', '1001', 'desk:off')
    await wait(20)
    expect(t.kook.calls).toHaveLength(before)
    expect((await t.a.get(board)).me.shift).toBe('on')
    expect(await tap(t, 'break', '1001', next, BOOSTER_CHANNEL)).toContain('暂时休息')
  })

  it('同卡上下班互不影响，重启后保留工作台、状态及点击去重记录', async () => {
    const t = await setup()
    await post(t)
    expect(await tap(t, 'break')).toContain('暂时休息')
    expect((await t.a.get(board)).me).toMatchObject({ online: false, shift: 'break' })
    expect((await t.b.get(board)).me).toMatchObject({ online: true, shift: 'on' })
    const off = await t.click('m-1', '1002', 'desk:off', BOOSTER_CHANNEL)
    expect(off.reply).toContain('已下班')
    expect(t.kook.calls.at(-1)).toMatchObject({ path: '/message/create', body: { type: 1, target_id: BOOSTER_CHANNEL, temp_target_id: '1002' } })
    await shop.restart()
    expect(await state(t)).toMatchObject({ channelId: BOOSTER_CHANNEL, pinned: true })
    expect((await t.b.get(board)).me).toMatchObject({ online: false, shift: 'off' })
    expect(await tap(t, 'on', '1002')).toContain('接单中')
    t.emitClick(await t.socket(), 'm-1', '1002', 'desk:off', BOOSTER_CHANNEL, off.eventId)
    await wait(20)
    expect(t.kook.calls).toHaveLength(5)
    expect((await t.a.get(board)).me.shift).toBe('break')
    expect((await t.b.get(board)).me.shift).toBe('on')
    const logs = (await t.admin.get('/admin/audit', { keyword: 'KOOK' })).list.filter(r => r.label === 'KOOK · 打手更新接单设置')
    expect(logs.map(r => r.username).sort()).toEqual(['player_a', 'player_b', 'player_b'])
  })

  it('并发发布只发送一次，发布途中换频道不会把旧卡登记到新频道', async () => {
    const t = await setup()
    let resume
    t.kook.failures.push(json => new Promise(resolve => {
      resume = () => resolve(json({ code: 0, data: { msg_id: 'm-1' } }))
    }))
    const sending = publish(t.admin)
    await until(() => resume, '开始发送共享卡')
    try {
      expect((await publish(t.admin)).code).toBe(409)
      await t.admin.post('/admin/settings', { kook: { boosterChannelId: '9999' } })
    } finally { resume() }
    expect((await sending).code).toBe(409)
    expect(await state(t)).toBeNull()
    expect(t.kook.calls).toHaveLength(1)
  })

  it('忽略错误频道、未知卡、伪造操作和私信命令，换频道后不再使用旧卡', async () => {
    const t = await setup()
    await post(t)
    const ws = await t.socket()
    await t.admin.post('/admin/settings', { kook: { workbench: { msgId: 'unknown', channelId: BOOSTER_CHANNEL } } })
    ws.emit({ s: 0, d: { channel_type: 'PERSON', author_id: '1001', type: 9, msg_id: randomUUID(), content: '工作台' } })
    t.emitClick(ws, 'unknown', '1001', 'desk:off')
    t.emitClick(ws, 'm-1', '1001', 'desk:off', CS_CHANNEL)
    for (const value of ['desk:today:1002', 'desk:off:1002', 'desk:unknown', 'desk:home', 'accept:fake']) {
      t.emitClick(ws, 'm-1', '1001', value)
    }
    await wait(20)
    expect(t.kook.calls).toHaveLength(2)
    for (const client of [t.a, t.b]) expect((await client.get(board)).me.shift).toBe('on')
    await t.admin.post('/admin/settings', { kook: { enabled: false } })
    expect(await tap(t, 'off')).toMatch(/关闭|停用/)
    expect((await t.a.get(board)).me.shift).toBe('on')
    await t.admin.post('/admin/settings', { kook: { enabled: true, boosterChannelId: '9999' } })
    expect(await state(t)).toBeNull()
    t.emitClick(ws, 'm-1', '1001', 'desk:off', BOOSTER_CHANNEL)
    await wait(20)
    expect((await t.a.get(board)).me.shift).toBe('on')
    expect(t.kook.calls).toHaveLength(3)
  })

  it('按每次点击时的绑定和登录资格校验，权限失败只提示点击人', async () => {
    const t = await setup()
    await post(t)
    const { id } = await t.admin.get('/admin/me')
    await t.admin.post('/admin/staff/kook', { id, kookId: '2002' })
    for (const user of ['2001', '2002']) expect(await tap(t, 'today', user)).toMatch(/打手|权限/)
    await t.admin.post('/admin/staff/kook', { id: t.a.id, kookId: '' })
    expect(await tap(t, 'off')).toMatch(/绑定/)
    await t.admin.post('/admin/staff/kook', { id: t.a.id, kookId: '1001' })
    await t.admin.post('/admin/staff/reset-password', { id: t.a.id, password: randomUUID() })
    expect(await tap(t, 'off')).toMatch(/改.*密码/)
    expect(shop.db.load('staff').find(s => s.id === t.a.id).online).toBe(true)
    await t.admin.post('/admin/staff/status', { id: t.b.id, status: 'disabled' })
    expect(await tap(t, 'month', '1002')).toMatch(/停用|绑定/)
    const pending = await t.admin.post('/admin/staff/booster', { name: '小周', games: ['df-top'] })
    await t.admin.post('/admin/staff/kook', { id: pending.id, kookId: '1003' })
    expect(await tap(t, 'orders', '1003')).toMatch(/开通/)
    expect(t.kook.calls.slice(2).map(c => c.body.content).join(' ')).not.toMatch(/¥|小林|小江|尾号/)
  })

  it('同卡只查本人的订单尾号、今日收入、本月业绩和固排，不回显顾客资料、表单及备注', async () => {
    const t = await setup()
    await post(t)
    await t.a.post('/admin/booster/partner/invite', { boosterId: t.b.id })
    await t.b.post('/admin/booster/partner/respond', { boosterId: t.a.id, accept: true })
    const { id: orderId, version } = await t.order()
    const assigned = await t.cs.post('/admin/orders/dispatch', { orderId, version, boosterIds: [t.a.id], note: '派单备注-秘密' })
    await t.a.post('/admin/booster/accept', { orderId, version: assigned.version })
    const ready = await t.cs.get('/admin/orders/detail', { id: orderId })
    await t.cs.post('/admin/orders/start', { orderId, expectedAssignment: { status: ready.status, stateAt: ready.stateAt, ids: [t.a.id] } })
    await t.settled()
    const mine = await tap(t, 'orders')
    expect(mine).toContain('进行中')
    expect(mine).toContain(orderId.slice(-6))
    expect(await tap(t, 'orders', '1002')).not.toContain(orderId.slice(-6))
    expect(await tap(t, 'off')).toContain('已下班')
    expect(await tap(t, 'partner')).toContain(t.b.name)
    expect(await tap(t, 'partner', '1002')).toContain(t.a.name)
    await t.a.post('/admin/booster/report', { orderId, text: '不显示报单资料', images: [] })
    const done = await t.admin.post('/admin/orders/confirm', { orderId })
    await t.settled()
    const money = '¥' + (done.split / 100).toFixed(2)
    expect(done.split).toBeGreaterThan(0)
    // 两人几乎同时点同一个按钮。每条请求必须携带自己的临时收件人，绝不能更新公共卡片。
    const start = t.kook.calls.length
    const [a, b] = await Promise.all(['1001', '1002'].map(id => t.click('m-1', id, 'desk:today', BOOSTER_CHANNEL)))
    expect(a.reply).toContain(money)
    expect(b.reply).toContain('¥0.00')
    const simultaneous = t.kook.calls.slice(start)
    expect(simultaneous).toHaveLength(2)
    expect(simultaneous.every(c => c.path === '/message/create' && c.body.type === 1 && c.body.target_id === BOOSTER_CHANNEL)).toBe(true)
    expect(simultaneous.map(c => c.body.temp_target_id).sort()).toEqual(['1001', '1002'])
    expect(await tap(t, 'month')).toContain(money)
    expect(await tap(t, 'month', '1002')).toContain('¥0.00')
    expect(await tap(t, 'orders')).toContain(orderId.slice(-6))
    const replies = t.kook.calls.filter(c => c.body.temp_target_id)
    const content = replies.map(c => c.body.content).join(' ')
    for (const secret of [orderId, ...Object.values(t.info).slice(1), 'PC 国服', '秘密', '不显示报单资料', 'buyer_a']) expect(content).not.toContain(secret)
    expect(t.kook.calls.some(c => c.path.startsWith('/direct-message/'))).toBe(false)
  })

  it('查询和上下班分开限流，互不占用其他打手和派单按钮的次数', async () => {
    const t = await setup()
    await post(t)
    for (let i = 0; i < 10; i++) expect(await tap(t, 'today')).toContain('¥0.00')
    expect(await tap(t, 'orders')).toMatch(/频繁/)
    expect(await tap(t, 'month', '1002')).toContain('¥0.00')
    for (let i = 0; i < 5; i++) {
      expect(await tap(t, 'break')).toContain('暂时休息')
      expect(await tap(t, 'on')).toContain('接单中')
    }
    expect(await tap(t, 'off')).toMatch(/频繁/)
    expect((await t.a.get(board)).me.shift).toBe('on')
    expect(await tap(t, 'off', '1002')).toContain('已下班')
    const o = await t.order()
    await t.cs.post('/admin/orders/dispatch', { orderId: o.id, version: o.version, boosterIds: [t.a.id] })
    await t.settled()
    const card = t.cards(o.id).find(c => c.kind === 'dispatched')
    expect((await t.click(card.msg_id, '1001', 'accept:' + o.id)).reply).toBe('已接单')
  })

  it('置顶失败仍可用，临时回复失败不回退到公开消息或私信，不重复修改状态', async () => {
    const t = await setup()
    t.kook.failures.push(json => json({ code: 0, data: { msg_id: 'm-1' } }), deny)
    expect(await post(t)).toMatchObject({ created: true, pinned: false })
    expect(await state(t)).toMatchObject({ pinned: false })
    expect(await tap(t, 'month')).toContain('¥0.00')
    t.kook.failures.push(deny)
    await tap(t, 'off')
    await wait(30)
    expect(t.kook.calls).toHaveLength(4)
    expect((await t.a.get(board)).me.shift).toBe('off')
    const logs = (await t.admin.get('/admin/audit', { keyword: 'KOOK' })).list.filter(r => r.label === 'KOOK · 打手更新接单设置')
    expect(logs).toHaveLength(1)
    // 再次发布可重试置顶。补发失败时继续使用原卡片。
    expect(await post(t)).toMatchObject({ created: false, pinned: true })
    expect(t.kook.calls.at(-1)).toMatchObject({ path: '/message/pin', body: { msg_id: 'm-1' } })
    t.kook.failures.push(deny)
    expect((await publish(t.admin, { replace: true })).code).toBe(502)
    expect(await tap(t, 'on')).toContain('接单中')
  })
})

describe('KOOK 卡片内容', () => {
  const staff = new Map([['s1', { id: 's1', name: '小鹿(met)all(met)', kookId: '1001' }], ['s2', { id: 's2', name: '夜神' }]])
  const order = {
    id: '202612160001', version: 3, status: 'dispatching', offlineService: true, releasedAt: 10, hallSize: 2, quantity: 1, amount: 27600,
    goods: { title: '机密 **加粗** [链接](http://x) (met)all(met)', categoryId: 'df-secret', optionGroup: '常驻单', optionLabel: '988W', unit: '单', deliverMode: 'service' },
    preferredBoosters: [{ id: 's1', name: '小鹿(met)all(met)' }, { id: 's2', name: '夜神' }],
  }

  it('转义商品名和昵称里的 KMarkdown 与 @ 语法，只 @ 已绑定的打手', () => {
    const { content, live } = renderCard('released', order, { ref: 10 }, { staffById: staff, origin: null, kook: { mentionAll: true } })
    expect(live).toBe(true)
    const texts = JSON.parse(content)[0].modules.flatMap((m) => [m.text?.content, ...(m.elements || []).map((e) => e.text?.content ?? e.content)]).filter(Boolean)
    const joined = texts.join('\n')
    expect(joined.match(/\(met\)/g)).toHaveLength(2) // 只有 (met)1001(met)
    expect(joined).toContain('(met)1001(met)')
    expect(joined).toContain('＠夜神')
    expect(joined).not.toMatch(/\[链接\]\(http/)
    expect(joined).not.toContain('(met)all(met)')
    expect(content).not.toContain('click":"link') // 本机版没有外部地址，不带链接按钮
  })

  it('内测地址存在时带链接按钮，过时的卡片去掉按钮', () => {
    const env = { staffById: staff, origin: 'https://abc.trycloudflare.com', kook: { mentionAll: true } }
    const open = renderCard('released', order, { ref: 10 }, env)
    expect(open.content).toContain('https://abc.trycloudflare.com/admin.html#/b/hall/202612160001')
    const stale = renderCard('released', { ...order, status: 'assigned' }, { ref: 10 }, env)
    expect(stale.live).toBe(false)
    expect(stale.content).not.toContain('return-val')
  })
})
