import { beforeEach, describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { buildDemoServices } from '../src/mock/seed.js'
import { expectErr, setup } from './helpers.js'

const releasePath = '/admin/orders/release'
const startPath = '/admin/orders/start'
const hallPath = '/admin/booster/hall'
const snapshot = (o) => ({ status: o.status, stateAt: o.stateAt, ids: o.boosterIds })

describe('线下服务预约、开放报名与客服开工', () => {
  let env, cs, first, second, firstId, secondId
  const book = (extra) => env.create('peak-01', 2, { optionId: 'p01', ...extra })
  const product = () => env.shop('GET', '/goods/detail', { id: 'peak-01' })
  const board = (mine = false) => cs('GET', '/admin/workbench/cs', { mine })
  const detail = (id) => cs('GET', '/admin/orders/detail', { id })
  const buyer = (id) => env.shop('GET', '/orders/detail', { id })
  const hall = (orderId) => first('GET', hallPath, { orderId }).orders
  const apply = (orderId) => first('POST', hallPath + '/apply', { orderId, mode: 'solo' })
  const dispatch = (orderId, boosterIds = [firstId]) => cs('POST', '/admin/orders/dispatch', { orderId, boosterIds })
  const resize = (orderId, size) => cs('POST', '/admin/orders/hall-size', { orderId, size })
  const release = (order, size = 1, call = cs) => call('POST', releasePath, { orderId: order.id, size, expectedAmount: order.amount })
  const accept = (orderId, player = first) => player('POST', '/admin/booster/accept', { orderId })
  const start = (order, call = cs) => call('POST', startPath, { orderId: order.id, expectedAssignment: snapshot(order) })
  const cancel = (orderId) => env.shop('POST', '/orders/cancel', { orderId })
  const refund = (orderId) => env.shop('POST', '/orders/refund', { orderId, reason: '申请售后' })

  beforeEach(() => {
    env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    env.write('orders', [])
    cs = env.as('kefu1')
    first = env.as('dashou1')
    second = env.as('dashou5')
    firstId = env.staffOf('dashou1').id
    secondId = env.staffOf('dashou5').id
  })

  it('商城服务直接待派单，客户端不能绕过线下流程、伪造报名或开始时间', () => {
    const { sales } = product()
    const extra = { deferPayment: false, offlineService: false, releasedAt: env.clock, paidAt: env.clock, startedAt: env.clock, firstStartedAt: env.clock }
    const order = book(extra)
    const single = env.create('g1010', 1, { ...extra, form: ['PC 国服', '小舟', 'demo'] })
    expect(env.api.routeKeys()).not.toContain('POST /admin/orders/confirm-receipt')
    const desk = board()
    expect(desk.columns).not.toHaveProperty('reservations')
    expect(desk.counts).not.toHaveProperty('reservations')
    expect(desk.counts).toMatchObject({ dispatching: 2, awaitingStart: 0 })
    for (const row of [order, single]) {
      expect(row).toMatchObject({ status: 'dispatching', offlineService: true, startedAt: null, paidAt: null, expireAt: null, canCancel: true, canRefund: false })
      expect(row).not.toHaveProperty('paymentDeferred')
      expect(row).not.toHaveProperty('releasedAt')
      expect(detail(row.id).actions).toEqual(['dispatch', 'release', 'cancel', 'remark'])
      expectErr(() => env.pay(row.id), ERR.STATE)
      expectErr(() => refund(row.id), ERR.STATE)
      expectErr(() => env.admin('POST', '/admin/orders/refund', { orderId: row.id }), ERR.STATE)
      expectErr(() => apply(row.id), ERR.STATE)
      expectErr(() => resize(row.id, 1), ERR.STATE)
    }
    env.clock += 3600000
    expect(board(true).columns.dispatching).toHaveLength(2)
    expect(hall()).toEqual([])
    expect(product()).toMatchObject({ sales, vip: { spent: 0 } })
    expect(dispatch(order.id).status).toBe('assigned')
    expect(hall()).toEqual([])
  })

  it('海报商品填写游戏和联系资料，客服可查看，报名者不可查看，接单打手看不到联系方式', () => {
    const order = book({ form: ['PC 国服', '演示昵称', '客服专用联系信息'] })
    expect(detail(order.id).form.map((f) => f.value)).toEqual(['PC 国服', '演示昵称', '客服专用联系信息'])
    release(order)
    expect(hall(order.id)[0]).not.toHaveProperty('form')
    dispatch(order.id)
    expect(accept(order.id).form.map((f) => f.value)).toEqual(['PC 国服', '演示昵称'])
    start(detail(order.id))
    const active = first('GET', '/admin/booster/workbench').tabs.serving[0]
    expect(active.form.map((f) => f.value)).toEqual(['PC 国服', '演示昵称'])
  })

  it('开放报名需要有效角色、金额及人数，开放后保留指定成员、报名与撤回', () => {
    const order = book({ preferredBoosterIds: [firstId, secondId], remark: '仅客服查看' })
    const orderId = order.id
    const payload = { orderId, size: 2, expectedAmount: order.amount }
    expectErr(() => env.shop('POST', releasePath, payload), ERR.UNAUTHORIZED)
    expectErr(() => first('POST', releasePath, payload), ERR.FORBIDDEN)
    expectErr(() => cs('POST', releasePath, { ...payload, orderId: 'missing' }), ERR.NOT_FOUND)
    for (const size of [undefined, 0, 1.5, 3, '2', true]) {
      expectErr(() => cs('POST', releasePath, { ...payload, size }), ERR.BAD_REQUEST)
    }
    for (const expectedAmount of [undefined, null, true, 0, -1, order.amount + 0.5, String(order.amount)]) {
      expectErr(() => cs('POST', releasePath, { ...payload, expectedAmount }), ERR.BAD_REQUEST)
    }
    expectErr(() => cs('POST', releasePath, { ...payload, expectedAmount: order.amount - 1 }), ERR.STATE)
    expectErr(() => release(order, 1), ERR.STATE)
    env.clock += 1000
    const opened = release(order, 2, env.admin)
    expect(opened).toMatchObject({
      status: 'dispatching', paidAt: null, releasedAt: env.clock, releasedBy: env.staffOf('admin').name,
      hallSize: 2, hallCount: 0, hallGroups: [],
    })
    expect(opened.events.at(-1)).toMatchObject({ kind: 'release', byId: env.staffOf('admin').id })
    expect(detail(orderId).actions).toEqual(['dispatch', 'cancel', 'remark'])
    expectErr(() => release(order, 2), ERR.STATE)
    expectErr(() => resize(orderId, 1), ERR.STATE)
    apply(orderId)
    expect(hall(orderId)).toMatchObject([{ status: 'dispatching', releasedAt: env.clock, paidAt: null, named: true, count: 1, mine: 'solo', size: 2 }])
    expect(board(true).columns.dispatching[0].hallGroups).toMatchObject([{ members: [{ id: firstId }] }])
    for (const row of [buyer(orderId), hall(orderId)[0]]) {
      for (const key of ['releasedBy', 'hallGroups', 'hallEntries', 'adminRemark']) expect(row).not.toHaveProperty(key)
    }
    expect(JSON.stringify(hall(orderId))).not.toContain(order.remark)
    first('POST', hallPath + '/withdraw', { orderId })
    expect(detail(orderId).hallCount).toBe(0)
    expect(dispatch(orderId, [firstId, secondId]).status).toBe('assigned')
  })

  it('双人全部接单后等待客服开始，开工前不可报单或获取账号，拒绝过期和不完整的派单快照', () => {
    const goods = env.read('goods')
    goods.find((g) => g.id === 'peak-01').deliver.form = [{ label: '游戏账号', required: true, visible: 'serving' }]
    env.write('goods', goods)
    const { sales } = product()
    const order = book({ form: ['demo-private'] })
    const orderId = order.id
    const assigned = dispatch(orderId, [firstId, secondId])
    expect(accept(orderId, second).status).toBe('assigned')
    expectErr(() => start(assigned), ERR.STATE)
    env.clock += 1000
    const accepted = accept(orderId)
    expect(accepted).toMatchObject({ status: 'awaitingStart', acceptedAt: env.clock, acceptedCount: 2, actions: ['giveUp'], form: [] })
    expect(buyer(orderId)).toMatchObject({ status: 'awaitingStart', canCancel: false, canRefund: false, startedAt: null })
    expect(board().columns.awaitingStart).toMatchObject([{ id: orderId, actions: ['start', 'withdraw', 'remark'] }])
    for (const player of [first, second]) {
      expect(player('GET', '/admin/booster/workbench')).toMatchObject({ me: { active: 1 }, tabs: { awaitingStart: [{ id: orderId, form: [] }] } })
      expectErr(() => player('POST', '/admin/booster/report', { orderId, text: '过早报单' }), ERR.STATE)
    }
    const waiting = detail(orderId)
    const expected = snapshot(waiting)
    expectErr(() => start(waiting, first), ERR.FORBIDDEN)
    expectErr(() => start(waiting, env.shop), ERR.UNAUTHORIZED)
    for (const expectedAssignment of [undefined, snapshot(assigned), { ...expected, ids: [secondId, firstId] }, { ...expected, stateAt: 0 }]) {
      expectErr(() => cs('POST', startPath, { orderId, expectedAssignment }), ERR.STATE)
    }
    const [stored] = env.read('orders')
    env.write('orders', [{ ...stored, acceptedBoosterIds: [firstId] }])
    expectErr(() => start(waiting), ERR.STATE)
    env.write('orders', [stored])
    expect(product()).toMatchObject({ sales, vip: { spent: 0 } })
    env.clock += 60000
    const active = start(waiting, env.admin)
    expect(active).toMatchObject({ status: 'serving', acceptedAt: waiting.acceptedAt, startedAt: env.clock, firstStartedAt: env.clock, paidAt: null })
    expect(active.events.at(-1)).toMatchObject({ kind: 'start', byId: env.staffOf('admin').id })
    expectErr(() => start(waiting), ERR.STATE)
    expect(buyer(orderId)).toMatchObject({ canCancel: false, canRefund: true, startedAt: env.clock, paidAt: null })
    for (const row of [buyer(orderId), active]) expect(JSON.stringify(row)).not.toContain('demo-private')
    expect(first('GET', '/admin/booster/order', { id: orderId })).toMatchObject({ form: [{ value: 'demo-private' }], actions: ['report', 'giveUp'] })
    expect(product()).toMatchObject({ sales: sales + order.quantity, vip: { spent: order.amount } })
  })

  it.each(['撤回', '退单', '停用'])('待开始时%s退回待派单，首次开工前允许取消', (method) => {
    const { id: orderId } = book()
    dispatch(orderId)
    expectErr(() => cancel(orderId), ERR.STATE)
    accept(orderId)
    const waiting = detail(orderId)
    expectErr(() => cancel(orderId), ERR.STATE)
    expectErr(() => refund(orderId), ERR.STATE)
    if (method === '撤回') cs('POST', '/admin/orders/withdraw', { orderId })
    if (method === '退单') first('POST', '/admin/booster/give-up', { orderId, reason: '临时离开' })
    if (method === '停用') env.admin('POST', '/admin/staff/status', { id: firstId, status: 'disabled' })
    expectErr(() => start(waiting), ERR.STATE)
    expect(detail(orderId)).toMatchObject({ status: 'dispatching', boosterIds: [], acceptedAt: null, startedAt: null })
    expect(buyer(orderId).canCancel).toBe(true)
    expect(cancel(orderId).status).toBe('cancelled')
  })

  it('开工后重派重开不会重复累计消费和销量，客服审核售后只记录线下处理', () => {
    const { sales } = product()
    const order = book()
    const orderId = order.id
    dispatch(orderId)
    accept(orderId)
    const initial = start(detail(orderId))
    env.clock += 5000
    const returned = cs('POST', '/admin/orders/withdraw', { orderId, reason: '重新安排' })
    expect(returned).toMatchObject({ status: 'dispatching', startedAt: null, firstStartedAt: initial.startedAt })
    expect(returned.actions).not.toContain('cancel')
    expectErr(() => cancel(orderId), ERR.STATE)
    expectErr(() => cs('POST', '/admin/orders/cancel', { orderId }), ERR.STATE)
    dispatch(orderId, [secondId])
    accept(orderId, second)
    const next = start(detail(orderId))
    expect(next).toMatchObject({ startedAt: env.clock, firstStartedAt: initial.startedAt, paidAt: null })
    expect(product()).toMatchObject({ sales: sales + order.quantity, vip: { spent: order.amount } })
    expectErr(() => env.admin('POST', '/admin/orders/refund', { orderId }), ERR.STATE)
    expect(refund(orderId).status).toBe('refunding')
    const result = cs('POST', '/admin/orders/review', { orderId, approve: true })
    expect(result).toMatchObject({ status: 'refunded', paidAt: null })
    expect(result.events.at(-1).text).toContain('线下处理')
    expect(product()).toMatchObject({ sales, vip: { spent: 0 } })
  })

  it('旧版已付款单仍自动进入大厅，接单后同样等待客服开工', () => {
    env.write('goods', buildDemoServices(env.clock))
    const order = env.create('g1009', 3)
    const paid = env.pay(order.id)
    expect(hall(order.id)).toMatchObject([{ status: 'dispatching', paidAt: env.clock }])
    expectErr(() => release(order), ERR.STATE)
    dispatch(order.id)
    expect(accept(order.id).status).toBe('awaitingStart')
    const active = start(detail(order.id))
    expect(active).toMatchObject({ status: 'serving', paidAt: paid.paidAt })
  })

  it.each(['买家', '客服'])('%s 取消已开放的预约后清空报名并禁止再次派单', (by) => {
    const order = book()
    const orderId = order.id
    release(order)
    apply(orderId)
    if (by === '买家') cancel(orderId)
    else cs('POST', '/admin/orders/cancel', { orderId, reason: '取消预约' })
    expect(detail(orderId)).toMatchObject({ status: 'cancelled', paidAt: null })
    expect(env.read('orders')[0]).not.toHaveProperty('hallEntries')
    expect(hall(orderId)).toEqual([])
    expect(board().counts.dispatching).toBe(0)
    expectErr(() => apply(orderId), ERR.STATE)
    expectErr(() => dispatch(orderId), ERR.STATE)
  })
})
