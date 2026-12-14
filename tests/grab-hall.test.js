import { beforeEach, describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { expectErr, setup, startService } from './helpers.js'

const hall = '/admin/booster/hall'
const sizePath = '/admin/orders/hall-size'

describe('抢单大厅', () => {
  let env, cs, orderId, buyer, a, b, other
  const detail = () => cs('GET', '/admin/orders/detail', { id: orderId })
  const board = () => cs('GET', '/admin/workbench/cs').columns.dispatching
  const resize = (size, call = cs) => call('POST', sizePath, { orderId, size })
  const dispatch = (...people) => cs('POST', '/admin/orders/dispatch', { orderId, boosterIds: people.map((p) => p.id) })

  function member(username) {
    const { id, name } = env.staffOf(username)
    const call = env.as(username)
    const list = (query) => call('GET', hall, query)
    return {
      id, name, call, list,
      row: () => list({ orderId }).orders[0],
      apply: (mode = 'solo', partnerId) => call('POST', hall + '/apply', { orderId, mode, partnerId }),
      withdraw: () => call('POST', hall + '/withdraw', { orderId }),
      workOrder: () => call('GET', '/admin/booster/order', { id: orderId }),
      unbind: (partner) => call('POST', '/admin/booster/partner/unbind', { boosterId: partner.id }),
    }
  }

  function bind() {
    a.call('POST', '/admin/booster/partner/invite', { boosterId: b.id })
    b.call('POST', '/admin/booster/partner/respond', { boosterId: a.id, accept: true })
  }

  function amendOrder(fields) {
    const orders = env.read('orders')
    Object.assign(orders.find((o) => o.id === orderId), fields)
    env.write('orders', orders)
  }

  function expectHidden(view, ...people) {
    const text = JSON.stringify(view)
    for (const { id, name } of people) {
      expect(text).not.toContain(JSON.stringify(id))
      expect(text).not.toContain(name)
    }
  }

  beforeEach(() => {
    env = setup({ catalog: 'new' })
    cs = env.as('kefu1')
    const order = board().find((o) => o.goods.id === 'secret-01')
    orderId = order.id
    buyer = (method, path, data) => env.api.handle(method, path, data, { userId: order.userId })
    a = member('dashou1')
    b = member('dashou2')
    other = member('dashou4')
  })

  it('只有打手可查看、报名和撤销，只有客服与管理员可调整人数', () => {
    for (const [method, path] of [['GET', hall], ['POST', hall + '/apply'], ['POST', hall + '/withdraw']]) {
      expectErr(() => env.shop(method, path), ERR.UNAUTHORIZED)
      for (const call of [cs, env.admin]) expectErr(() => call(method, path), ERR.FORBIDDEN)
    }
    expectErr(() => resize(1, env.shop), ERR.UNAUTHORIZED)
    expectErr(() => resize(1, a.call), ERR.FORBIDDEN)
    for (const size of [0, 3, 1.5, '2']) expectErr(() => resize(size), ERR.BAD_REQUEST)
    resize(1)
    expect(a.row().size).toBe(1)
    resize(2, env.admin)
    expect(detail().hallSize).toBe(2)
  })

  it('所有待派单可见，指定只标记本人，兼容旧单人记录和两名意向打手', () => {
    const preferred = [a, b].map(({ id, name }) => ({ id, name, family: false }))
    amendOrder({ preferredBooster: preferred[0] })
    expect(a.row().named).toBe(true)
    expect(b.row().named).toBe(false)
    amendOrder({ preferredBoosters: preferred })
    expectErr(() => resize(1), ERR.STATE)
    const ids = board().map((o) => o.id).sort()
    for (const person of [a, b, other, member('dashou6')]) {
      const orders = person.list().orders
      expect(orders.map((o) => o.id).sort()).toEqual(ids)
      expect(orders.find((o) => o.id === orderId)).toMatchObject({
        size: 2, named: person === a || person === b, mine: '', count: 0, assignedToMe: false,
      })
    }
    other.apply()
    expect(other.row()).toMatchObject({ count: 1, mine: 'solo', named: false })
    expectHidden(other.list(), a, b)
  })

  it('多人同时报名不抢占名额，不自动接单，买家和其他打手看不到报名名单', () => {
    resize(1)
    const people = [a, b, other]
    for (const p of people) expect(p.row().count).toBe(0)
    for (const p of people) p.apply()
    expectErr(() => b.apply(), ERR.STATE)
    for (const p of people) {
      const row = p.row()
      expect(row).toMatchObject({ id: orderId, size: 1, count: 3, mine: 'solo', status: 'dispatching' })
      expectHidden(row, ...people.filter((q) => q !== p))
      for (const key of ['buyer', 'userId', 'form', 'remark', 'adminRemark', 'events', 'hallEntries', 'hallGroups']) {
        expect(row).not.toHaveProperty(key)
      }
      expectErr(p.workOrder, ERR.NOT_FOUND)
    }
    const receipt = buyer('GET', '/orders/detail', { id: orderId })
    expectHidden(receipt, ...people)
    for (const key of ['hallEntries', 'hallGroups', 'hallCount', 'hallSize']) expect(receipt).not.toHaveProperty(key)
    expect(detail()).toMatchObject({ hallCount: 3, boosterIds: [], status: 'dispatching' })
    b.withdraw()
    expectErr(b.withdraw, ERR.STATE)
    expect(b.row()).toMatchObject({ mine: '', count: 2 })
  })

  it('组队按人计数，双方都能撤销整组，客服在详情和派单台看到相同分组、时间和等级', () => {
    bind()
    const joinedAt = env.clock
    a.apply('pair', b.id)
    env.clock += 1000
    other.apply()
    for (const [self, peer] of [[a, b], [b, a]]) {
      const page = self.list({ orderId })
      expect(page).toMatchObject({
        me: { id: self.id }, partner: { id: peer.id, name: peer.name },
        orders: [{ id: orderId, count: 3, mine: 'pair', partnerJoined: true }],
      })
      expectHidden(page, other)
      expectErr(() => self.apply(), ERR.STATE)
    }
    expectHidden(other.list(), a, b)
    const { boosters, columns } = cs('GET', '/admin/workbench/cs')
    const person = ({ id, name }) => ({ id, name, rank: boosters.find((p) => p.id === id).rank })
    for (const view of [detail(), columns.dispatching.find((o) => o.id === orderId)]) {
      expect(view).toMatchObject({
        hallCount: 3, hallSize: 2,
        hallGroups: [
          { at: joinedAt, members: [person(a), person(b)] },
          { at: env.clock, members: [person(other)] },
        ],
      })
      expect(view).not.toHaveProperty('hallEntries')
    }
    expectErr(() => resize(1), ERR.STATE)
    b.withdraw()
    expect(a.row()).toMatchObject({ mine: '', count: 1, partnerJoined: false })
    a.apply('pair', b.id)
    a.withdraw()
    expect(b.row()).toMatchObject({ mine: '', count: 1 })
    expect(other.row().mine).toBe('solo')
  })

  it('拒绝冒名、过期固排和重复组队，不能代替单独报名的搭档撤回', () => {
    expectErr(() => a.apply('unknown'), ERR.BAD_REQUEST)
    expectErr(() => a.apply('solo', b.id), ERR.BAD_REQUEST)
    expectErr(() => a.apply('pair', b.id), ERR.STATE)
    bind()
    for (const id of [undefined, a.id, other.id]) expectErr(() => a.apply('pair', id), ERR.STATE)
    resize(1)
    expectErr(() => a.apply('pair', b.id), ERR.STATE)
    resize(2)
    b.apply()
    expect(a.row()).toMatchObject({ count: 1, mine: '', partnerJoined: true })
    expectErr(() => a.apply('pair', b.id), ERR.STATE)
    expectErr(a.withdraw, ERR.STATE)
    b.unbind(a)
    expectErr(() => a.apply('pair', b.id), ERR.STATE)
    expect(b.row()).toMatchObject({ count: 1, mine: 'solo' })
  })

  it('报名时同时校验本人和固排的接单状态、擅长专区和剩余单量', () => {
    bind()
    const blocked = () => {
      expect(b.row().blocked).toBeTruthy()
      expect(a.row().pairBlocked).toBeTruthy()
      expectErr(() => b.apply(), ERR.STATE)
      expectErr(() => a.apply('pair', b.id), ERR.STATE)
      expect(detail().hallCount).toBe(0)
    }
    b.call('POST', '/admin/me/status', { online: false })
    blocked()
    b.call('POST', '/admin/me/status', { online: true, games: ['df-war'] })
    blocked()
    b.call('POST', '/admin/me/status', { games: ['df-secret'] })
    const staff = env.read('staff')
    staff.find((s) => s.id === b.id).maxActive = b.list().me.active
    env.write('staff', staff)
    blocked()
    a.apply()
    expect(a.row().mine).toBe('solo')
  })

  it('解绑清除未派单的组队报名，保留他人报名；停用打手同时撤销其报名', () => {
    bind()
    a.apply('pair', b.id)
    other.apply()
    b.unbind(a)
    expect(a.row()).toMatchObject({ mine: '', count: 1 })
    expect(other.row().mine).toBe('solo')
    bind()
    a.apply('pair', b.id)
    env.admin('POST', '/admin/staff/status', { id: b.id, status: 'disabled' })
    expect(a.list({ orderId })).toMatchObject({ partner: null, orders: [{ mine: '', count: 1 }] })
    expect(detail().hallGroups).toMatchObject([{ members: [{ id: other.id }] }])
  })

  it('退款审核时解绑，撤销退款后不恢复旧组队，正式退款后禁止再报名', () => {
    bind()
    b.apply('pair', a.id)
    other.apply()
    buyer('POST', '/orders/refund', { orderId })
    expect(a.row()).toMatchObject({ status: 'refunding', count: 3 })
    expectErr(other.withdraw, ERR.STATE)
    a.unbind(b)
    buyer('POST', '/orders/refund-cancel', { orderId })
    expect(a.row()).toMatchObject({ status: 'dispatching', count: 1, mine: '' })
    expect(other.row().mine).toBe('solo')
    buyer('POST', '/orders/refund', { orderId })
    cs('POST', '/admin/orders/review', { orderId, approve: true })
    expect(other.row()).toMatchObject({ status: 'refunded', count: 1 })
    expect(a.row()).toBeUndefined()
    expectErr(() => a.apply(), ERR.STATE)
  })

  it('派单后保留本人结果，未报名的接单人仅可按单号查，其他人无权查看或继续报名', () => {
    expectErr(() => a.call('POST', hall + '/apply', { orderId: 'missing', mode: 'solo' }), ERR.NOT_FOUND)
    a.apply()
    dispatch(b)
    expect(a.list().orders.find((o) => o.id === orderId)).toMatchObject({
      status: 'assigned', count: 1, mine: 'solo', assignedToMe: false,
    })
    expectHidden(a.row(), b)
    expect(b.list().orders.some((o) => o.id === orderId)).toBe(false)
    expect(b.row()).toMatchObject({ count: 1, mine: '', assignedToMe: true })
    expectHidden(b.row(), a)
    expect(other.row()).toBeUndefined()
    expect(other.list().orders.some((o) => o.id === orderId)).toBe(false)
    expectErr(() => other.apply(), ERR.STATE)
    expectErr(a.withdraw, ERR.STATE)
    expectErr(() => resize(1), ERR.STATE)
    expectErr(a.workOrder, ERR.NOT_FOUND)
  })

  it('报单被驳回后退单再派，新打手只能看到本轮报单和驳回原因，客服保留两轮记录', () => {
    const image = 'data:image/png;base64,iVBORw0KGgo='
    a.apply()
    dispatch(a)
    a.call('POST', '/admin/booster/accept', { orderId })
    startService(cs, orderId)
    a.call('POST', '/admin/booster/report', { orderId, text: a.name + ' 的战绩', images: [image] })
    env.admin('POST', '/admin/orders/reject-report', { orderId, reason: a.name + ' 请补图' })
    a.call('POST', '/admin/booster/give-up', { orderId, reason: '临时有事' })

    // 不拨动时钟，上一轮报单和本轮派单在同一毫秒。
    b.apply()
    dispatch(b)
    expect(b.workOrder().reports).toEqual([])
    const accepted = b.call('POST', '/admin/booster/accept', { orderId })
    expect(accepted).toMatchObject({ reports: [], lastReject: null })
    expectHidden(accepted, a)
    startService(cs, orderId)
    b.call('POST', '/admin/booster/report', { orderId, text: '本轮完成' })
    env.admin('POST', '/admin/orders/reject-report', { orderId, reason: '请补充局数' })
    const own = b.workOrder()
    expect(own).toMatchObject({ reports: [{ text: '本轮完成', images: [] }], lastReject: { reason: '请补充局数' } })
    expectHidden(own, a)
    expect(detail().reports).toMatchObject([{ text: a.name + ' 的战绩', images: [image] }, { text: '本轮完成' }])
  })

  it('未保存本轮起点的旧订单按派单时间过滤，缺时间时按事件顺序识别报单', () => {
    dispatch(b)
    const prior = { text: '旧轮报单', at: env.clock - 1000 }
    const current = { text: '本轮报单', at: env.clock + 1000 }
    amendOrder({ reportOffset: undefined, reports: [prior, current] })
    expect(b.workOrder().reports).toMatchObject([{ text: current.text }])
    amendOrder({
      dispatchedAt: null,
      reports: [{ text: prior.text }, { text: current.text }],
      events: ['dispatch', 'report', 'giveup', 'dispatch', 'accept', 'report'].map((kind) => ({ kind })),
    })
    expect(b.workOrder().reports).toMatchObject([{ text: current.text }])
  })

  it('正式派出后解绑不撤销订单，非固排打手互相匿名，退单重新开放并清空旧报名', () => {
    bind()
    a.apply('pair', b.id)
    other.apply()
    dispatch(a, b)
    expect(a.row()).toMatchObject({ status: 'assigned', count: 3, assignedToMe: true })
    expect(a.workOrder().teammate).toBe(b.name)
    expect(b.workOrder().teammate).toBe(a.name)
    b.unbind(a)
    expect(detail().boosterIds).toEqual([a.id, b.id])
    expectHidden(a.row(), b, other)
    expectHidden(b.workOrder(), a, other)
    expect(b.row().count).toBe(3)
    for (const p of [a, b]) p.call('POST', '/admin/booster/accept', { orderId })
    b.call('POST', '/admin/booster/give-up', { orderId, reason: '临时有事' })
    expect(detail()).toMatchObject({ status: 'dispatching', hallCount: 0, hallGroups: [], boosterIds: [] })
    for (const p of [a, b, other]) expect(p.row()).toMatchObject({ mine: '', assignedToMe: false, count: 0 })
    other.apply()
    expect(other.row().count).toBe(1)
  })
})
