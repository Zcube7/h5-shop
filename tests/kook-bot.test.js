import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { renderCard } from '../server/kook-cards.mjs'
import { createGateway } from '../server/kook-gateway.mjs'
import { localShop } from './local-helpers.js'

const CS_CHANNEL = '9001'
const BOOSTER_CHANNEL = '9002'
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
    if (path === '/message/create') return json({ code: 0, data: { msg_id: 'm-' + calls.length } })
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
  async function click(msgId, userId, value) {
    const ws = await socket()
    const before = kook.calls.length
    const eventId = 'evt-' + ++seq
    ws.emit({ s: 0, sn: seq, d: { type: 255, msg_id: eventId, extra: { type: 'message_btn_click', body: { msg_id: msgId, user_id: userId, value, target_id: '' } } } })
    const reply = await until(() => kook.calls.slice(before).find((c) => c.body.temp_target_id === userId), '点击回复')
    return { reply: reply.body.content, eventId, ws }
  }
  return { kook, admin, cs, a, b, buyer, info, order, cards, settled, click, sql, socket }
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
