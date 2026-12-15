import { beforeEach, describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { expectErr, setupDemoServices, startService } from './helpers.js'

describe('双人派单', () => {
  let env, cs, orderId, first, second, other
  const staffOrder = () => cs('GET', '/admin/orders/detail', { id: orderId })
  const dispatch = (boosterIds = [first.id, second.id]) =>
    cs('POST', '/admin/orders/dispatch', { orderId, boosterIds, note: '内部派单备注' })

  function member(username) {
    const { id, name } = env.staffOf(username)
    const call = env.as(username)
    return {
      id, name,
      order: () => call('GET', '/admin/booster/order', { id: orderId }),
      board: () => call('GET', '/admin/booster/workbench'),
      act: (action, data) => call('POST', '/admin/booster/' + action, { orderId, ...data }),
    }
  }

  beforeEach(() => {
    env = setupDemoServices()
    env.write('orders', []) // 只统计本单的工作量与收入
    cs = env.as('kefu1')
    first = member('dashou5')
    second = member('dashou1')
    other = member('dashou3')
    const form = ['PC 国服', '钻石', '123456789', 'pw-secret', '微信 abc']
    orderId = env.create('g1009', 3, { form }).id
    env.pay(orderId)
  })

  it('另一位客服已派单或改派时拒绝旧弹窗提交', () => {
    const send = (snapshot) => cs('POST', '/admin/orders/dispatch', {
      orderId, boosterIds: [other.id],
      expectedAssignment: { status: snapshot.status, stateAt: snapshot.stateAt, ids: snapshot.boosterIds },
    })
    const before = staffOrder()
    const firstAssignment = dispatch()
    expectErr(() => send(before), ERR.STATE)
    const latest = dispatch([first.id])
    expectErr(() => send(firstAssignment), ERR.STATE)
    expect(staffOrder().boosterIds).toEqual([first.id])
    expect(send(latest).boosterIds).toEqual([other.id])
  })

  it('两人都接单并由客服开始服务后才给密码，组外打手无权查看和操作', () => {
    expect(dispatch()).toMatchObject({
      status: 'assigned', boosterId: first.id, boosterIds: [first.id, second.id], split: 900,
      boosters: [first, second].map(({ id, name }) => ({ id, name, accepted: false, split: 450 })),
    })
    expectErr(other.order, ERR.NOT_FOUND)
    expectErr(() => other.act('accept'), ERR.NOT_FOUND)
    for (const b of [first, second]) {
      expect(b.board()).toMatchObject({ me: { active: 1 }, tabs: { assigned: [{ id: orderId }] } })
    }
    expect(second.act('accept')).toMatchObject({
      status: 'assigned', teamSize: 2, acceptedCount: 1, acceptedByMe: true, teammate: '', actions: ['giveUp'],
    })
    expect(first.order()).toMatchObject({ acceptedByMe: false, acceptedCount: 1, teammate: '', actions: ['accept', 'decline'] })
    expect(staffOrder().boosters.map((b) => b.accepted)).toEqual([false, true])
    expect(JSON.stringify(second.order())).not.toContain('pw-secret')
    expectErr(() => second.act('accept'), ERR.STATE)
    expectErr(() => second.act('decline', { reason: '临时有事' }), ERR.STATE)
    expectErr(() => first.act('give-up', { reason: '还未接单' }), ERR.STATE)
    expectErr(() => second.act('report', { text: '提前报单' }), ERR.STATE)
    expectErr(() => startService(cs, orderId), ERR.STATE)
    first.act('accept')
    expect(first.order().status).toBe('awaitingStart')
    expect(JSON.stringify(second.order())).not.toContain('pw-secret')
    expectErr(() => second.act('report', { text: '未开始' }), ERR.STATE)
    startService(cs, orderId)
    for (const b of [first, second]) {
      expect(b.order()).toMatchObject({ status: 'serving', acceptedCount: 2, acceptedByMe: true })
      expect(b.order().form.find((f) => f.label === '游戏密码').value).toBe('pw-secret')
    }
    const buyer = env.shop('GET', '/orders/detail', { id: orderId })
    for (const key of ['boosterId', 'boosterIds', 'acceptedBoosterIds', 'boosters', 'split', 'dispatchNote']) expect(buyer).not.toHaveProperty(key)
    for (const value of [first.name, second.name, '内部派单备注', 'pw-secret']) expect(JSON.stringify(buyer)).not.toContain(value)
  })

  it('任一人代表全组报单，整单只确认一次，分成按派单顺序处理余分，退款冲销两人收入', () => {
    dispatch()
    second.act('accept')
    first.act('accept')
    startService(cs, orderId)
    second.act('report', { text: '已完成' })
    expectErr(() => first.act('report', { text: '重复报单' }), ERR.STATE)
    env.admin('POST', '/admin/orders/reject-report', { orderId, reason: '补充说明' })
    first.act('report', { text: '已补充' })
    expect(env.admin('POST', '/admin/orders/confirm', { orderId })).toMatchObject({ status: 'completed', split: 900 })
    expectErr(() => env.admin('POST', '/admin/orders/confirm', { orderId }), ERR.STATE)

    // 4500 分 × 33% = 1485 分，首人 743 分，次人 742 分，与接受顺序无关。
    const changed = env.admin('POST', '/admin/orders/split', { orderId, orderType: 't2', ratio: 33 })
    expect(changed).toMatchObject({ split: 1485, boosters: [{ split: 743 }, { split: 742 }] })
    for (const [b, split] of [[first, 743], [second, 742]]) {
      expect(b.order()).toMatchObject({ status: 'completed', split, incomeCounted: true })
      expect(b.board()).toMatchObject({ me: { active: 0 }, month: { done: 1, income: split } })
    }
    const month = () => env.admin('GET', '/admin/dashboard', { days: 7 }).team.month
    expect(month()).toMatchObject({ done: 1, gmv: 4500, share: 1485 })
    env.admin('POST', '/admin/orders/refund', { orderId, reason: '售后退款' })
    for (const b of [first, second]) expect(b.board().month).toMatchObject({ done: 0, income: 0 })
    expect(month()).toMatchObject({ done: 0, gmv: 0, share: 0 })
  })

  it('按任一成员筛选和导出都只返回一单，接单上限对两名成员同时生效', () => {
    const staff = env.read('staff')
    for (const s of staff) if ([first.id, second.id].includes(s.id)) s.maxActive = 1
    env.write('staff', staff)
    dispatch()
    const cards = env.shop('GET', '/boosters')
    for (const b of [first, second]) {
      expect(cards.find((c) => c.id === b.id).status).toBe('busy')
      expect(cs('GET', '/admin/orders/list', { boosterId: b.id }).list.map((o) => o.id)).toEqual([orderId])
      const csv = cs('GET', '/admin/orders/export', { boosterId: b.id })
      expect(csv.text).toContain(first.name + '、' + second.name)
    }
  })

  it('退款暂停时保留接单进度，若期间停用第二人则撤销退款后重新派单', () => {
    dispatch()
    first.act('accept')
    env.shop('POST', '/orders/refund', { orderId })
    expect(second.order().actions).toEqual([])
    env.shop('POST', '/orders/refund-cancel', { orderId })
    expect(first.order()).toMatchObject({ acceptedByMe: true, acceptedCount: 1 })
    second.act('accept')
    env.shop('POST', '/orders/refund', { orderId })
    env.admin('POST', '/admin/staff/status', { id: second.id, status: 'disabled' })
    env.shop('POST', '/orders/refund-cancel', { orderId })
    expect(staffOrder()).toMatchObject({ status: 'dispatching', boosterIds: [], acceptedBoosterIds: [] })
  })

  it('待确认时停用一名打手，驳回后整组回到待派单', () => {
    dispatch()
    first.act('accept')
    second.act('accept')
    startService(cs, orderId)
    first.act('report', { text: '完成' })
    env.admin('POST', '/admin/staff/status', { id: second.id, status: 'disabled' })
    expect(staffOrder().status).toBe('confirming')
    env.admin('POST', '/admin/orders/reject-report', { orderId, reason: '需要继续服务' })
    expect(staffOrder()).toMatchObject({ status: 'dispatching', boosterIds: [] })
    expect(env.shop('GET', '/orders/detail', { id: orderId }).events.at(-1).text).toBe('正在为你重新安排打手')
    expect(first.board().me.active).toBe(0)
  })

  it('交换顺序不算改派，换人后原成员也要重新接单', () => {
    dispatch()
    first.act('accept')
    expectErr(() => dispatch([second.id, first.id]), ERR.STATE)
    expect(first.order().acceptedByMe).toBe(true)
    env.as('dashou3')('POST', '/admin/me/status', { online: true })
    dispatch([first.id, other.id])
    expectErr(second.order, ERR.NOT_FOUND)
    expect(first.order()).toMatchObject({ acceptedCount: 0, acceptedByMe: false, teammate: '' })
    expect(other.act('accept').status).toBe('assigned')
    expect(first.act('accept').status).toBe('awaitingStart')
    expect(startService(cs, orderId).status).toBe('serving')
  })

  it.each(['拒单', '等待队友时退单', '服务中退单', '撤回', '停用次人'])('%s 后整组退回待派单', (reason) => {
    dispatch()
    first.act('accept')
    if (reason === '拒单') second.act('decline', { reason })
    else if (reason === '等待队友时退单') first.act('give-up', { reason })
    else {
      second.act('accept')
      if (reason === '服务中退单') {
        startService(cs, orderId)
        second.act('give-up', { reason })
      }
      if (reason === '撤回') cs('POST', '/admin/orders/withdraw', { orderId, reason })
      if (reason === '停用次人') env.admin('POST', '/admin/staff/status', { id: second.id, status: 'disabled' })
    }
    expect(staffOrder()).toMatchObject({ status: 'dispatching', boosterId: '', boosterIds: [], boosters: [] })
    expectErr(first.order, ERR.NOT_FOUND)
    expect(first.board().me.active).toBe(0)
  })

  it('校验人数、重复编号、停用和不存在的打手，同时兼容两种单人派单入口', () => {
    const payload = { orderId, boosterIds: [first.id, second.id] }
    expectErr(() => env.as('dashou1')('POST', '/admin/orders/dispatch', payload), ERR.FORBIDDEN)
    expectErr(() => cs('POST', '/admin/orders/dispatch', { ...payload, boosterId: first.id }), ERR.BAD_REQUEST)
    for (const ids of [[], [first.id, first.id], [first.id, second.id, other.id]]) {
      expectErr(() => dispatch(ids), ERR.BAD_REQUEST)
    }
    expectErr(() => dispatch([first.id, 'missing']), ERR.NOT_FOUND)
    env.admin('POST', '/admin/staff/status', { id: other.id, status: 'disabled' })
    expectErr(() => dispatch([first.id, other.id]), ERR.STATE)
    expect(staffOrder().status).toBe('dispatching')
    expect(dispatch([first.id])).toMatchObject({ boosterId: first.id, boosterIds: [first.id] })
    cs('POST', '/admin/orders/dispatch', { orderId, boosterId: second.id })
    expect(second.act('accept')).toMatchObject({ teamSize: 1, status: 'awaitingStart', split: 900 })
    startService(cs, orderId)

    // 升级前的单人订单只保存 boosterId 和 acceptedAt。
    const [legacy] = env.read('orders')
    delete legacy.boosterIds
    delete legacy.acceptedBoosterIds
    env.write('orders', [legacy])
    expect(second.order()).toMatchObject({ teamSize: 1, acceptedByMe: true, acceptedCount: 1, split: 900 })
    expect(staffOrder().boosterIds).toEqual([second.id])
  })
})
