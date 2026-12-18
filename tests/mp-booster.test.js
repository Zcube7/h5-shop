// 打手端的完整操作都从小程序通道走一遍：拒单、退单、带截图报单和重试、收入、抢单大厅、固排、个人资料。
// 业务规则本身在网页后台的测试里已经覆盖，这里确认它们不带 Cookie、只凭微信身份也一样成立。
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { servicePrice } from '../src/constants/vip.js'
import { fakeWechat, localShop } from './local-helpers.js'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKu8AAAAASUVORK5CYII='
const send = (api, path, body = {}, headers) => api.request(path, { method: 'POST', body, headers })

// 一家开了小程序打手端的店：管理员、两名已经在小程序里绑定并改过密码、正在接单的打手，和一位名册里的顾客。
async function open() {
  const shop = await localShop({ wechat: fakeWechat() })
  const admin = shop.client()
  const password = randomUUID()
  await admin.post('/admin/setup', { username: 'owner', name: '店主', password, confirmPassword: password })
  await admin.post('/admin/mp/settings', { booster: true })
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
  const a = await booster('player_a', '小林')
  const b = await booster('player_b', '阿辰')
  const customer = await admin.post('/admin/customers/save', { kookName: '老顾客', kookId: '512345678901234567', vipFloor: 0 })
  const quote = await admin.get('/admin/assisted/quote', { goodsId: 'top-02', userId: customer.userId })
  const price = servicePrice(quote.options.find((o) => o.id === 'p11')).price
  const detail = (id) => admin.get('/admin/orders/detail', { id })
  const order = async () => (await admin.post('/admin/orders/create', {
    goodsId: 'top-02', optionId: 'p11', expectedAmount: price, quantity: 1, form: ['PC 国服'], gameId: 'game-8475', teamCode: 'team-6832', userId: customer.userId,
  }, { 'Idempotency-Key': randomUUID() })).id
  const dispatch = async (id, ...team) => admin.post('/admin/orders/dispatch', { orderId: id, version: (await detail(id)).version, boosterIds: team.map((x) => x.id) })
  const start = async (id, ...team) => {
    const ready = await detail(id)
    return admin.post('/admin/orders/start', { orderId: id, expectedAssignment: { status: ready.status, stateAt: ready.stateAt, ids: team.map((x) => x.id) } })
  }
  const mine = (api, id) => api.get('/admin/booster/order', { id })
  return { shop, admin, a, b, order, detail, dispatch, start, mine }
}

it('打手在小程序里拒单、退单、带截图报单；网络重试不会重复报单，截图只有本单的打手能看', async () => {
  const { shop, admin, a, b, order, detail, dispatch, start, mine } = await open()
  try {
    // 拒单要写原因；拒掉后订单回到待派单，不再出现在我的工作台。
    const first = await order()
    await dispatch(first, a)
    let view = await mine(a, first)
    expect(view).toMatchObject({ status: 'assigned', actions: ['accept', 'decline'], teamSize: 1 })
    expect(view.gameId).toBeUndefined()
    expect(await send(a, '/admin/booster/decline', { orderId: first, reason: ' ', version: view.version })).toMatchObject({ code: 400, message: '请填写拒单原因' })
    expect(await a.post('/admin/booster/decline', { orderId: first, reason: '这个时间段有别的单了', version: view.version })).toBe(true)
    expect((await detail(first)).status).toBe('dispatching')
    expect((await send(a, '/admin/booster/order?id=' + first, undefined)).code).not.toBe(0)
    expect((await a.request('/admin/booster/order?id=' + first)).code).toBe(404)

    // 重新派给我：页面上是旧版本号时接不了单；接单后还没开始也可以退单。
    await dispatch(first, a)
    expect(await send(a, '/admin/booster/accept', { orderId: first, version: view.version })).toMatchObject({ code: 409, message: '订单已更新，请刷新后重试' })
    view = await mine(a, first)
    view = await a.post('/admin/booster/accept', { orderId: first, version: view.version })
    expect(view).toMatchObject({ status: 'awaitingStart', actions: ['giveUp'], acceptedByMe: true })
    expect(await a.post('/admin/booster/give-up', { orderId: first, reason: '临时有事无法继续', version: view.version })).toBe(true)
    expect((await a.get('/admin/booster/workbench')).tabs).toMatchObject({ assigned: [], awaitingStart: [], serving: [] })

    // 开始服务后才看得到游戏 ID 和组队码。
    const second = await order()
    await dispatch(second, a)
    await a.post('/admin/booster/accept', { orderId: second, version: (await mine(a, second)).version })
    expect((await mine(a, second)).teamCode).toBeUndefined()
    await start(second, a)
    view = await mine(a, second)
    expect(view).toMatchObject({ status: 'serving', actions: ['report', 'giveUp'], gameId: 'game-8475', teamCode: 'team-6832' })
    expect((await a.get('/admin/booster/workbench')).tabs.serving.map((o) => o.id)).toEqual([second])

    // 报单带两张截图。同一个请求编号再发一次（比如网络超时后重试）得到同样的结果，不会多出一条报单。
    const key = randomUUID()
    const report = { orderId: second, text: '完成 3 局，保底已达成', images: [png, png], version: view.version }
    expect(await send(a, '/admin/booster/report', { ...report, text: '' }, { 'Idempotency-Key': randomUUID() })).toMatchObject({ code: 400, message: '请写完成说明' })
    const reported = await a.post('/admin/booster/report', report, { 'Idempotency-Key': key })
    expect(reported).toMatchObject({ status: 'confirming', actions: [] })
    expect(reported.reports).toHaveLength(1)
    expect(reported.reports[0].images).toHaveLength(2)
    const again = await a.post('/admin/booster/report', report, { 'Idempotency-Key': key })
    expect(again.reports).toHaveLength(1)
    expect((await detail(second)).reports).toHaveLength(1)
    // 同一个编号换了内容会被拒绝；不带编号、用旧版本号重新提交也交不上。
    expect((await send(a, '/admin/booster/report', { ...report, text: '换个说法' }, { 'Idempotency-Key': key })).code).toBe(409)
    expect((await send(a, '/admin/booster/report', report)).code).toBe(409)

    // 截图要带这单打手自己的令牌才能下载。
    const shot = reported.reports[0].images[0]
    expect(shot).toMatch(/^\/api\/files\//)
    const mineShot = await a.file(shot)
    expect(mineShot.status).toBe(200)
    expect(mineShot.headers.get('content-type')).toBe('image/png')
    expect((await b.file(shot)).status).toBe(404)
    expect((await fetch(shop.origin + shot)).status).toBe(404)

    // 管理员驳回后可以重新报单，并沿用上次交过的截图；确认后计入今天和本月的收入。
    await admin.post('/admin/orders/reject-report', { orderId: second, reason: '请补充局数' })
    view = await mine(a, second)
    expect(view).toMatchObject({ status: 'serving', lastReject: { reason: '请补充局数' } })
    const redo = await a.post('/admin/booster/report', { orderId: second, text: '共 5 局，截图同上', images: [shot], version: view.version }, { 'Idempotency-Key': randomUUID() })
    expect(redo.reports).toHaveLength(2)
    expect(redo.reports[0]).toMatchObject({ rejectReason: '请补充局数' })
    await admin.post('/admin/orders/confirm', { orderId: second })
    const board = await a.get('/admin/booster/workbench')
    expect(board.tabs.completed.map((o) => o.id)).toEqual([second])
    expect(board.today).toMatchObject({ done: 1 })
    expect(board.today.income).toBeGreaterThan(0)
    const income = await a.get('/admin/booster/orders')
    expect(income).toMatchObject({ done: 1, income: board.today.income })
    expect(income.months).toHaveLength(6)
    expect(income.list.map((o) => o.id)).toEqual([second])
    expect(income.list[0]).toMatchObject({ status: 'completed', incomeCounted: true, split: board.today.income })
    expect((await b.get('/admin/booster/orders')).list).toEqual([])
  } finally { await shop.close() }
}, 30000)

it('打手在小程序里结成固排，在抢单大厅单人或组队报名、撤回；休息时不能报名', async () => {
  const { shop, admin, a, b, order, detail } = await open()
  try {
    // A 邀请 B，B 接受。
    let mine = await a.get('/admin/booster/partner')
    expect(mine).toMatchObject({ partner: null, incoming: [], outgoing: [] })
    expect(mine.candidates.map((p) => p.id)).toEqual([b.id])
    expect((await send(a, '/admin/booster/partner/invite', { boosterId: a.id })).code).toBe(400)
    mine = await a.post('/admin/booster/partner/invite', { boosterId: b.id })
    expect(mine.outgoing.map((p) => p.name)).toEqual(['阿辰'])
    expect((await b.get('/admin/booster/partner')).incoming.map((p) => p.name)).toEqual(['小林'])
    expect((await b.post('/admin/booster/partner/respond', { boosterId: a.id, accept: true })).partner).toMatchObject({ id: a.id, name: '小林', online: true })
    expect((await a.get('/admin/booster/partner')).partner).toMatchObject({ id: b.id, name: '阿辰' })

    // 客服开放一笔两人单。A 带着固排一起报名，B 那边也显示已报名；任何一人撤回，两人一起退出。
    const id = await order()
    const o = await detail(id)
    await admin.post('/admin/orders/release', { orderId: id, size: 2, expectedAmount: o.amount })
    let hall = await a.get('/admin/booster/hall')
    expect(hall).toMatchObject({ me: { id: a.id, online: true, active: 0, maxActive: 6 }, partner: { id: b.id } })
    expect(hall.orders).toHaveLength(1)
    expect(hall.orders[0]).toMatchObject({ id, status: 'dispatching', size: 2, count: 0, mine: '', blocked: '', pairBlocked: '', amount: o.amount })
    expect((await send(a, '/admin/booster/hall/apply', { orderId: id, mode: 'team' })).code).toBe(400)
    expect(await a.post('/admin/booster/hall/apply', { orderId: id, mode: 'pair', partnerId: b.id, version: hall.orders[0].version })).toBe(true)
    expect((await a.get('/admin/booster/hall')).orders[0]).toMatchObject({ mine: 'pair', count: 2 })
    expect((await b.get('/admin/booster/hall')).orders[0]).toMatchObject({ mine: 'pair', count: 2 })
    expect((await send(b, '/admin/booster/hall/apply', { orderId: id, mode: 'solo' })).message).toBe('你已报名此单')
    expect(await b.post('/admin/booster/hall/withdraw', { orderId: id })).toBe(true)
    expect((await a.get('/admin/booster/hall')).orders[0]).toMatchObject({ mine: '', count: 0 })

    // 休息中不能报名；回到接单中可以单人报名。解除固排不影响各自单独报的名。
    await a.post('/admin/me/status', { shift: 'break' })
    hall = await a.get('/admin/booster/hall')
    expect(hall.orders[0].blocked).toBe('正在休息')
    expect((await send(a, '/admin/booster/hall/apply', { orderId: id, mode: 'solo' })).message).toBe('正在休息')
    await a.post('/admin/me/status', { shift: 'on' })
    expect(await a.post('/admin/booster/hall/apply', { orderId: id, mode: 'solo' })).toBe(true)
    expect((await a.post('/admin/booster/partner/unbind', { boosterId: b.id })).partner).toBeNull()
    expect((await b.get('/admin/booster/partner')).partner).toBeNull()
    expect((await a.get('/admin/booster/hall')).orders[0]).toMatchObject({ mine: 'solo', count: 1, pairBlocked: '请先绑定固排' })
    // 客服看得到是谁报的名。
    expect((await detail(id)).hallGroups.map((g) => g.members.map((m) => m.name))).toEqual([['小林']])
  } finally { await shop.close() }
}, 30000)

it('打手在小程序里改自己的资料和头像，头像是公开图片；不能借此改别的字段', async () => {
  const { shop, a } = await open()
  try {
    const before = (await a.get('/admin/booster/workbench')).me
    expect(before).toMatchObject({ name: '小林', shift: 'on', games: ['df-top'] })
    const saved = await a.post('/admin/me/profile', { name: '小林同学', gender: 'female', rank: '技术A', bio: '晚上八点后在线', avatar: png, games: ['df-top'] })
    expect(saved).toMatchObject({ name: '小林同学', gender: 'female', rank: '技术A', bio: '晚上八点后在线', online: true })
    expect(saved.avatar).toMatch(/^\/api\/files\//)
    // 头像和商品图一样，小程序的图片组件不带任何身份也能加载。
    const res = await fetch(shop.origin + saved.avatar, { headers: { 'Sec-Fetch-Site': 'cross-site' } })
    expect(res.status).toBe(200)
    expect(res.headers.get('cross-origin-resource-policy')).toBe('cross-origin')
    // 不换头像时把原来的地址原样交回。
    expect((await a.post('/admin/me/profile', { ...saved, id: undefined, online: undefined, kookAvatar: undefined, bio: '' })).avatar).toBe(saved.avatar)
    for (const extra of [{ role: 'admin' }, { maxActive: 99 }, { id: a.id }]) {
      expect((await send(a, '/admin/me/profile', { name: '小林', games: ['df-top'], ...extra })).code).toBe(403)
    }
    expect(await send(a, '/admin/me/profile', { name: '小林', games: [] })).toMatchObject({ code: 400, message: '请至少选择一个擅长专区' })
    expect((await a.get('/admin/games')).some((g) => g.id === 'df-top')).toBe(true)
  } finally { await shop.close() }
}, 30000)
