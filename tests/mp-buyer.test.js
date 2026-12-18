// 顾客端的操作都从小程序通道走一遍：看订单和进度、改组队码、取消、售后、服务结果、会员等级、小家庭、个人资料。
// 业务规则本身在 H5 商城的测试里已经覆盖，这里确认它们不带 Cookie、只凭微信身份也一样成立，而且只看得到自己的订单。
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { servicePrice, vipBenefits } from '../src/constants/vip.js'
import { fakeWechat, localShop } from './local-helpers.js'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKu8AAAAASUVORK5CYII='
const send = (api, path, body = {}, headers) => api.request(path, { method: 'POST', body, headers })

// 一家顾客端、打手端都开了的店：两名在小程序里接单的打手，两位用开通码绑定了微信的名册顾客。
async function open({ vipFloor = 0 } = {}) {
  const shop = await localShop({ wechat: fakeWechat() })
  const admin = shop.client()
  const password = randomUUID()
  await admin.post('/admin/setup', { username: 'owner', name: '店主', password, confirmPassword: password })
  await admin.post('/admin/mp/settings', { buyer: true, booster: true })
  async function booster(username, name) {
    const temp = randomUUID()
    const { id } = await admin.post('/admin/staff/save', { username, name, role: 'booster', password: temp, games: ['df-top'], maxActive: 6 })
    const api = shop.mp()
    await api.login(username)
    await api.post('/mp/bind/staff', { username, password: temp })
    await api.post('/admin/me/password', { oldPassword: temp, newPassword: randomUUID() })
    await api.post('/admin/me/status', { shift: 'on' })
    return Object.assign(api, { id })
  }
  const issue = async (who) => (await admin.post('/admin/customers/activation', { id: who.userId, kookId: who.kookId })).code
  async function customer(kookName, kookId, wechat) {
    const { userId } = await admin.post('/admin/customers/save', { kookName, kookId, vipFloor })
    const api = Object.assign(shop.mp(), { userId, kookId })
    await api.login(wechat)
    await api.post('/mp/bind/buyer', { code: await issue(api) })
    return api
  }
  const a = await booster('player_a', '小林')
  const b = await booster('player_b', '阿辰')
  const me = await customer('老顾客', '512345678901234567', 'gu')
  const other = await customer('另一位', '67329', 'other')
  const detail = (id) => admin.get('/admin/orders/detail', { id })
  // 客服代客下单。顾客等级变了价格会跟着变，每次都重新取报价。
  async function order(who = me) {
    const quote = await admin.get('/admin/assisted/quote', { goodsId: 'top-02', userId: who.userId })
    return (await admin.post('/admin/orders/create', {
      goodsId: 'top-02', optionId: 'p11', expectedAmount: servicePrice(quote.options.find((o) => o.id === 'p11')).price, quantity: 1,
      form: ['PC 国服'], gameId: 'game-8475', teamCode: 'team-6832', userId: who.userId,
    }, { 'Idempotency-Key': randomUUID() })).id
  }
  const dispatch = async (id, ...team) => admin.post('/admin/orders/dispatch', { orderId: id, version: (await detail(id)).version, boosterIds: team.map((x) => x.id) })
  // 派给一名打手、打手接单、客服开始服务。
  async function serve(id, who = a) {
    await dispatch(id, who)
    await who.post('/admin/booster/accept', { orderId: id, version: (await who.get('/admin/booster/order', { id })).version })
    const ready = await detail(id)
    await admin.post('/admin/orders/start', { orderId: id, expectedAssignment: { status: ready.status, stateAt: ready.stateAt, ids: [who.id] } })
  }
  async function report(id, who = a) {
    const view = await who.get('/admin/booster/order', { id })
    return who.post('/admin/booster/report', { orderId: id, text: '共 3 局，全部完成', images: [png], version: view.version }, { 'Idempotency-Key': randomUUID() })
  }
  const mine = (id, who = me) => who.get('/orders/detail', { id })
  return { shop, admin, a, b, me, other, issue, order, detail, dispatch, serve, report, mine }
}

it('顾客在小程序里看订单和进度、改组队码、取消订单，看不到也动不了别人的订单', async () => {
  const { shop, admin, a, me, other, order, detail, dispatch, mine } = await open()
  try {
    const first = await order()
    const second = await order()
    const theirs = await order(other)

    // 列表按下单时间倒序、分页；列表里不带联系方式和组队码，详情里才有。
    expect(await me.get('/orders/counts')).toMatchObject({ all: 2, ongoing: 2, dispatching: 2, completed: 0, aftersale: 0 })
    const page = await me.get('/orders/list', { status: 'ongoing', page: 1, size: 1 })
    expect(page).toMatchObject({ hasMore: true, total: 2 })
    expect(page.list.map((o) => o.id)).toEqual([second])
    expect(page.list[0]).toMatchObject({ status: 'dispatching', canCancel: true, goods: { title: expect.any(String), unit: expect.any(String) } })
    expect(page.list[0].teamCode).toBeUndefined()
    expect(page.list[0].gameId).toBeUndefined()
    expect((await me.get('/orders/list', { status: 'ongoing', page: 2, size: 1 })).list.map((o) => o.id)).toEqual([first])
    expect((await me.get('/orders/list', { status: 'completed' })).list).toEqual([])

    let view = await mine(first)
    expect(view).toMatchObject({
      id: first, status: 'dispatching', gameId: 'game-8475', teamCode: 'team-6832', canEditTeamCode: true, canCancel: true, canRefund: false, report: null,
    })
    expect(view.events.length).toBeGreaterThan(0)

    // 改组队码要带订单版本：没带或带了旧的都改不了。
    expect((await send(me, '/orders/team-code', { orderId: first, teamCode: 'team-new' })).code).toBe(409)
    expect(await send(me, '/orders/team-code', { orderId: first, teamCode: ' ', version: view.version })).toMatchObject({ code: 400 })
    const changed = await me.post('/orders/team-code', { orderId: first, teamCode: ' team-new ', version: view.version })
    expect(changed).toMatchObject({ teamCode: 'team-new', version: view.version + 1 })
    expect(await send(me, '/orders/team-code', { orderId: first, teamCode: 'team-again', version: view.version }))
      .toMatchObject({ code: 409, message: '订单已更新，请刷新后重试' })
    expect((await detail(first)).teamCode).toBe('team-new')

    // 别人的订单：看不到，也改不了、取消不了、申请不了售后。
    expect(await me.request('/orders/detail?id=' + theirs)).toMatchObject({ code: 404, message: '订单不存在' })
    for (const [path, body] of [
      ['/orders/team-code', { orderId: theirs, teamCode: 'x', version: 1 }], ['/orders/cancel', { orderId: theirs }],
      ['/orders/refund', { orderId: theirs, reason: '买错了' }], ['/orders/refund-cancel', { orderId: theirs }],
    ]) expect((await send(me, path, body)).code, path).toBe(404)
    expect((await detail(theirs)).status).toBe('dispatching')
    expect((await other.get('/orders/list')).list.map((o) => o.id)).toEqual([theirs])

    // 派单前可以取消；派出去以后就不能自己取消了。
    expect(await me.post('/orders/cancel', { orderId: second })).toMatchObject({ status: 'cancelled', canCancel: false, canEditTeamCode: false })
    await dispatch(first, a)
    view = await mine(first)
    expect(view).toMatchObject({ status: 'assigned', canCancel: false })
    expect((await send(me, '/orders/cancel', { orderId: first })).code).toBe(409)
    expect(await me.get('/orders/counts')).toMatchObject({ all: 2, ongoing: 1, cancelled: 1 })
    // 「全部」里有已取消的订单，「进行中」里没有。
    expect((await me.get('/orders/list', { status: 'all' })).list.map((o) => o.status)).toEqual(['cancelled', 'assigned'])
    expect((await me.get('/orders/list', { status: 'ongoing' })).list.map((o) => o.id)).toEqual([first])

    // 顾客的操作记在操作日志里，带小程序的标记。
    const logs = (await admin.get('/admin/audit', { size: 100 })).list
    expect(logs.find((l) => l.action === 'mp:POST /orders/cancel' && l.outcome === 200)).toMatchObject({ label: '小程序 · 买家取消订单', target: second })
    expect(logs.filter((l) => l.action === 'mp:POST /orders/cancel' && l.outcome >= 400).map((l) => l.target).sort()).toEqual([first, theirs].sort())
  } finally {
    await shop.close()
  }
})

it('顾客在小程序里申请、撤销售后，看驳回原因和服务结果；服务截图只有本人和店里的人能看', async () => {
  const { shop, admin, a, b, me, other, order, serve, report, mine } = await open()
  try {
    // 服务还没开始不能申请售后。
    const id = await order()
    expect((await mine(id)).canRefund).toBe(false)
    expect(await send(me, '/orders/refund', { orderId: id, reason: '等待时间过长' })).toMatchObject({ code: 409, message: '服务尚未开始，如需取消请联系客服' })

    await serve(id)
    let view = await mine(id)
    expect(view).toMatchObject({ status: 'serving', canRefund: true, canCancel: false })
    expect((await send(me, '/orders/refund', { orderId: id, reason: '太'.repeat(51) })).code).toBe(400)

    // 申请后服务暂停，撤销后回到原来的状态。
    view = await me.post('/orders/refund', { orderId: id, reason: '等待时间过长：约好八点还没开始' })
    expect(view).toMatchObject({ status: 'refunding', refundFrom: 'serving', refundReason: '等待时间过长：约好八点还没开始', canRefund: false })
    expect(await me.get('/orders/counts')).toMatchObject({ refunding: 1, aftersale: 1, ongoing: 0 })
    expect((await me.get('/orders/list', { status: 'aftersale' })).list.map((o) => o.id)).toEqual([id])
    expect(await me.post('/orders/refund-cancel', { orderId: id })).toMatchObject({ status: 'serving', canRefund: true })
    expect((await send(me, '/orders/refund-cancel', { orderId: id })).code).toBe(409)

    // 再次申请被客服驳回：订单继续，顾客能看到驳回原因。
    await me.post('/orders/refund', { orderId: id, reason: '服务不满意' })
    await admin.post('/admin/orders/review', { orderId: id, approve: false, reason: '已和顾客沟通，继续服务' })
    view = await mine(id)
    expect(view).toMatchObject({ status: 'serving', refundRejectReason: '已和顾客沟通，继续服务', canRefund: true })
    expect(view.refundRejectedAt).toEqual(expect.any(Number))

    // 打手报单、客服确认后，顾客看到服务结果；截图在详情里，列表里不带。
    await report(id)
    expect(await mine(id)).toMatchObject({ status: 'confirming', report: null })
    await admin.post('/admin/orders/confirm', { orderId: id })
    view = await mine(id)
    expect(view).toMatchObject({ status: 'completed', canRefund: true, report: { text: '共 3 局，全部完成' } })
    expect(view.report.images).toHaveLength(1)
    const shot = view.report.images[0]
    expect(shot).toMatch(/^\/api\/files\//)
    expect((await me.get('/orders/list')).list[0].report.images).toEqual([])
    // 结单后组队码已清除。
    expect(view.teamCode).toBeFalsy()
    expect(view.canEditTeamCode).toBe(false)

    const stranger = shop.mp()
    await stranger.login('stranger')
    expect((await me.file(shot)).status).toBe(200)
    expect((await a.file(shot)).status).toBe(200)
    for (const who of [other, b, stranger, shop.mp()]) expect((await who.file(shot)).status).toBe(404)

    // 完成后 7 天内还能申请售后；客服通过后订单进「售后」，不能再申请。
    await me.post('/orders/refund', { orderId: id, reason: '服务未按约定完成' })
    await admin.post('/admin/orders/review', { orderId: id, approve: true })
    view = await mine(id)
    expect(view).toMatchObject({ status: 'refunded', canRefund: false, refundReason: '服务未按约定完成' })
    expect(view.refundedAt).toEqual(expect.any(Number))
    expect(await me.get('/orders/counts')).toMatchObject({ refunded: 1, aftersale: 1, completed: 0 })

    // 店里关掉「允许申请售后」后，小程序里同样不能申请。
    const next = await order()
    await serve(next, b)
    await admin.post('/admin/settings', { refundEnabled: false })
    expect((await mine(next)).canRefund).toBe(false)
    expect((await send(me, '/orders/refund', { orderId: next, reason: '买错了' })).code).toBe(409)
    expect((await me.get('/shop/info')).refundEnabled).toBe(false)
  } finally {
    await shop.close()
  }
})

it('顾客在小程序里看会员等级、固定小家庭、改个人资料；同一个微信可以既是打手又是顾客', async () => {
  const { shop, admin, a, b, me, other, issue, order, serve, report } = await open({ vipFloor: 1 })
  try {
    // 等级和累计消费：一单完成后计入消费。
    let profile = await me.get('/user/profile')
    expect(profile).toMatchObject({ id: me.userId, nickname: '老顾客', vip: { level: 1, name: 'VIP1', spent: 0, nextLevel: 2 } })
    expect(profile.vip.thresholds).toHaveLength(6)
    const id = await order()
    await serve(id)
    await report(id)
    await admin.post('/admin/orders/confirm', { orderId: id })
    const paid = (await me.get('/orders/detail', { id })).amount
    profile = await me.get('/user/profile')
    expect(profile.vip.spent).toBe(paid)
    expect(profile.vip.need).toBe(profile.vip.thresholds[1] - paid)
    // 权益明细 H5 商城和小程序用同一份。
    expect(vipBenefits(1).map(([label]) => label)).toEqual(['每周一次', '体验福利', '优先派单', 'VIP 小家庭', 'KOOK 专属频道', '生日福利'])
    expect(Object.fromEntries(vipBenefits(6))).toMatchObject({ 'VIP 小家庭': '30 名', 店长微信对接: '支持' })

    // 小家庭：VIP1 有两个名额，第一次要选满两人，确认后不能换。
    let family = await me.get('/user/vip-family')
    expect(family).toMatchObject({ level: 1, limit: 2, eligible: true, remaining: 2, members: [] })
    expect(family.candidates.map((c) => c.name).sort()).toEqual(['小林', '阿辰'].sort())
    expect(await send(me, '/user/vip-family', { boosterIds: [a.id] })).toMatchObject({ code: 400, message: '首次请选择两名打手' })
    expect(await send(me, '/user/vip-family', { boosterIds: [a.id, a.id] })).toMatchObject({ code: 400 })
    family = await me.post('/user/vip-family', { boosterIds: [a.id, b.id] })
    expect(family).toMatchObject({ remaining: 0, candidates: [] })
    expect(family.members.map((m) => m.name)).toEqual(['小林', '阿辰'])
    expect(await send(me, '/user/vip-family', { boosterIds: [a.id, b.id] })).toMatchObject({ code: 409, message: '当前名额已用完，已确认的打手不能更换' })
    // 另一位顾客的小家庭不受影响。
    expect((await other.get('/user/vip-family')).members).toEqual([])

    // 个人资料：昵称、简介、头像。头像是公开图片，小程序里直接显示。
    expect((await send(me, '/user/profile', { nickname: ' ' })).code).toBe(400)
    expect((await send(me, '/user/profile', { nickname: '一二三四五六七八九十一二三' })).code).toBe(400)
    const saved = await me.post('/user/profile', { nickname: '顾老板', avatarColor: '#07c160', bio: '晚上在线', avatar: png })
    expect(saved).toMatchObject({ nickname: '顾老板', avatarColor: '#07c160', bio: '晚上在线' })
    expect(saved.avatar).toMatch(/^\/api\/files\//)
    const image = await fetch(shop.origin + saved.avatar, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
    expect(image.status).toBe(200)
    expect(image.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    // 只改昵称不带头像：头像保持不变；传空字符串才是去掉头像。
    expect((await me.post('/user/profile', { nickname: '顾老板2' })).avatar).toBe(saved.avatar)
    expect((await me.post('/user/profile', { avatar: '' })).avatar).toBeFalsy()
    expect((await other.get('/user/profile')).nickname).toBe('另一位')

    // 打手小林自己也是店里的顾客：用新的开通码把顾客身份绑到他的微信上，两种身份同一个微信都能用。
    expect(await a.post('/mp/bind/buyer', { code: await issue(me) })).toMatchObject({
      bound: { buyer: true, staff: true }, buyer: { id: me.userId, nickname: '顾老板2' }, staff: { id: a.id },
    })
    expect((await a.get('/orders/counts')).all).toBe(1)
    expect((await a.get('/admin/booster/workbench')).me.id).toBe(a.id)
    // 顾客身份跟着开通码走：原来那个微信不再是这位顾客。
    expect((await me.request('/orders/counts')).code).toBe(401)
    expect(await me.login('gu')).toMatchObject({ bound: { buyer: false, staff: false }, buyer: null })
    // 解除顾客绑定不影响打手身份。
    expect(await a.post('/mp/unbind', { realm: 'buyer' })).toMatchObject({ bound: { buyer: false, staff: true }, buyer: null, staff: { id: a.id } })
    expect((await a.request('/orders/counts')).code).toBe(401)
    expect((await a.get('/admin/booster/workbench')).me.id).toBe(a.id)
  } finally {
    await shop.close()
  }
})
