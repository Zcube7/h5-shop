import { beforeEach, describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { demoFormValues } from '../src/utils/demoForm.js'
import { expectErr, setup, startService } from './helpers.js'

const id = '10001'
const path = '/user/vip-family'

describe('VIP 自选小窝打手', () => {
  let env, pair, extra, fourth
  const family = () => env.shop('GET', path)
  const select = (boosterIds = pair) => env.shop('POST', path, { boosterIds })
  const perks = (familyIds, birthday = '') => env.admin('POST', '/admin/users/perks', { id, familyIds, birthday })
  function bookService(quantity = 1) {
    const goods = env.shop('GET', '/goods/detail', { id: 'g1010' })
    return env.create(goods.id, quantity, { form: demoFormValues(goods.form) })
  }

  function acceptService(quantity) {
    const orderId = bookService(quantity).id
    env.as('kefu1')('POST', '/admin/orders/dispatch', { orderId, boosterIds: [fourth] })
    expect(env.as('dashou4')('POST', '/admin/booster/accept', { orderId }).status).toBe('awaitingStart')
    return orderId
  }

  function completeService(quantity) {
    const orderId = acceptService(quantity)
    const cs = env.as('kefu1')
    startService(cs, orderId)
    env.as('dashou4')('POST', '/admin/booster/report', { orderId, text: '服务已完成' })
    return env.admin('POST', '/admin/orders/confirm', { orderId })
  }

  beforeEach(() => {
    env = setup({ catalog: 'new' })
    // 通过实际开工与售后改变等级，单价 3200 分的服务每份正好跨越一级。
    env.admin('POST', '/admin/settings', { vipThresholds: [3200, 6400, 9600, 12800, 16000, 19200] })
    env.write('orders', [])
    pair = ['dashou5', 'dashou2'].map((name) => env.staffOf(name).id)
    extra = env.staffOf('dashou1').id
    fourth = env.staffOf('dashou4').id
  })

  it('服务开始后达到 VIP1 才能选择，首次必须恰好两名不同的启用打手，受限账号不能确认', () => {
    const orderId = acceptService()
    expect(family()).toMatchObject({ level: 0, eligible: false, limit: 0, remaining: 0, lockedAt: null })
    expectErr(() => select(), ERR.FORBIDDEN)
    expect(startService(env.as('kefu1'), orderId)).toMatchObject({ status: 'serving', paidAt: null })
    env.admin('POST', '/admin/staff/status', { id: extra, status: 'disabled' })
    const { candidates } = family()
    expect(candidates.map((b) => b.id)).toEqual(expect.arrayContaining(pair))
    expect(candidates.map((b) => b.id)).not.toContain(extra)
    for (const ids of [
      [], [pair[0]], [...pair, fourth], [pair[0], pair[0]],
      [pair[0], env.staffOf('kefu1').id], [pair[0], extra],
    ]) expectErr(() => select(ids), ERR.BAD_REQUEST)
    expect(family()).toMatchObject({ level: 1, eligible: true, limit: 2, remaining: 2, lockedAt: null })
    env.admin('POST', '/admin/users/status', { id, status: 'disabled' })
    expectErr(() => select(), ERR.FORBIDDEN)
  })

  it('VIP1 首次锁定两人，升级后按各档上限开放剩余名额', () => {
    completeService()
    expect(select()).toMatchObject({ level: 1, limit: 2, remaining: 0 })
    expectErr(() => select([extra]), ERR.STATE)
    for (const [i, limit] of [4, 8, 14, 20, 30].entries()) {
      completeService()
      const state = family()
      expect(state).toMatchObject({ level: i + 2, limit, remaining: limit - 2 })
      expect(state.members.map((m) => m.id)).toEqual(pair)
      expect(state.candidates.map((b) => b.id)).toContain(extra)
      expect(state.candidates.some((b) => pair.includes(b.id))).toBe(false)
    }
  })

  it('VIP2 可分批追加并享小窝折扣，售后降级保留锁定，再升级只开放剩余名额', () => {
    const orderId = completeService(2).id
    expectErr(() => select([extra]), ERR.BAD_REQUEST)
    expectErr(() => select([...pair, extra]), ERR.BAD_REQUEST)
    const { members, lockedAt } = select()
    expect(lockedAt).toBe(env.clock)
    expect(members.map((m) => m.id)).toEqual(pair)
    expect(members[0]).toMatchObject({ name: env.staffOf('dashou5').name, rank: expect.any(String), avatar: expect.any(String), active: true })
    env.clock += 1000
    env.api = env.make()
    expect(family()).toMatchObject({ level: 2, limit: 4, remaining: 2, members, lockedAt })
    expectErr(() => select([pair[0], extra]), ERR.STATE)
    const book = (preferredBoosterId) => env.create('top-01', 1, { optionId: 'p04', preferredBoosterId })
    expect(book(pair[0])).toMatchObject({ amount: 16296, goods: { benefit: '小窝打手', rate: 97 } })
    expect(book(extra).amount).toBe(16800)
    const added = select([extra])
    expect(added.remaining).toBe(1)
    expect(added.members.map((m) => m.id)).toEqual([...pair, extra])
    expect(book(extra).amount).toBe(16296)
    expectErr(() => select([fourth, env.staffOf('dashou3').id]), ERR.STATE)
    env.shop('POST', '/orders/refund', { orderId, reason: '申请售后' })
    env.admin('POST', '/admin/orders/review', { orderId, approve: true })
    expect(family()).toMatchObject({ level: 0, remaining: 0, members: added.members })
    expectErr(() => select([fourth]), ERR.STATE)
    expect(book(pair[0]).amount).toBe(16800)
    completeService()
    expect(family()).toMatchObject({ level: 1, remaining: 0, members: added.members })
    expectErr(() => select([fourth]), ERR.STATE)
    completeService()
    expect(family()).toMatchObject({ level: 2, remaining: 1, members: added.members })
    const full = select([fourth])
    expect(full.remaining).toBe(0)
    expect(full.members.map((m) => m.id)).toEqual([...pair, extra, fourth])
  })

  it('管理员能保存生日和额外名额，不能移除或替换玩家首次及追加锁定的成员', () => {
    completeService(2)
    select()
    const { lockedAt } = select([extra])
    const familyIds = [...pair, extra, fourth]
    expect(perks(familyIds, '02-29')).toMatchObject({ birthday: '02-29', familyIds })
    for (const ids of [[], pair, [pair[0], extra], [extra, pair[1]], [...pair, fourth]]) {
      expectErr(() => perks(ids), ERR.STATE)
    }
    expect(env.admin('GET', '/admin/users/perks', { id })).toMatchObject({ birthday: '02-29', familyIds })
    env.admin('POST', '/admin/staff/status', { id: pair[1], status: 'disabled' })
    const saved = family()
    expect(saved.lockedAt).toBe(lockedAt)
    expect(saved.members).toMatchObject([{ id: pair[0], active: true }, { id: pair[1], active: false }, { id: extra, active: true }])
    expect(saved.remaining).toBe(1)
    expectErr(() => select([extra]), ERR.STATE)
    expectErr(() => select([env.staffOf('dashou3').id]), ERR.STATE)
    expect(select([fourth]).remaining).toBe(0)
    expectErr(() => perks([...pair, extra]), ERR.STATE)
  })

  it('一次追加两人后客服名单、派单和用户详情同步，打手无权查看全店名单', () => {
    completeService(2)
    const orderId = bookService().id
    select()
    const { members, lockedAt } = select([extra, fourth])
    expect(members.map((m) => m.id)).toEqual([...pair, extra, fourth])
    perks([...pair, extra, fourth], '01-20')
    env.api = env.make()
    const { nickname } = env.shop('GET', '/user/profile')
    const cs = env.as('kefu1')
    expect(cs('GET', '/admin/me').role).toBe('cs')
    for (const request of [cs, env.admin]) {
      const list = (keyword, page = 1) => request('GET', '/admin/families', { keyword, page, size: 1 })
      const result = list(nickname)
      expect(result).toMatchObject({ total: 1, list: [{ id, nickname, vipLevel: 2, lockedAt, members }] })
      expect(list(env.staffOf('dashou4').name).total).toBe(1)
      for (const field of ['phone', 'email', 'birthday', 'adminRemark']) expect(result.list[0]).not.toHaveProperty(field)
      expect(list(nickname, 2).list).toEqual([])
      expect(list('不存在的小窝').total).toBe(0)
      expect(request('GET', '/admin/users/detail', { id }).vipFamily).toMatchObject({ lockedAt, members })
      const dispatch = request('GET', '/admin/orders/detail', { id: orderId })
      expect(dispatch.status).toBe('dispatching')
      expect(dispatch.buyer.vipFamily.members.map((m) => m.id)).toEqual([...pair, extra, fourth])
      expect(dispatch.buyer).not.toHaveProperty('birthday')
      expect(dispatch.buyer.vipFamily.members[0]).not.toHaveProperty('avatar')
    }
    expectErr(() => cs('GET', '/admin/users/perks', { id }), ERR.FORBIDDEN)
    expectErr(() => env.as('dashou1')('GET', '/admin/families'), ERR.FORBIDDEN)
    expectErr(() => env.shop('GET', '/admin/families'), ERR.UNAUTHORIZED)
  })

  it('VIP6 可追加至 30 人，已固定名单不因改个人资料、过期表单或其他账号而改变', () => {
    completeService(6)
    const template = env.staffOf('dashou1')
    const extraStaff = Array.from({ length: 28 }, (_, i) => ({
      ...template, id: 'plus' + i, username: 'demo' + i, name: '新打手' + i,
    }))
    env.write('staff', [...env.read('staff'), ...extraStaff])
    select()
    const ids = extraStaff.map((s) => s.id)
    const full = select(ids)
    expect(full.members).toHaveLength(30)
    expect(full.remaining).toBe(0)
    expectErr(() => select([extra]), ERR.STATE)
    env.shop('POST', '/user/profile', { familyIds: [], familyLockedCount: 0, familyLockedAt: null })
    expect(family().members).toEqual(full.members)
    const other = env.read('users').find((u) => u.id !== id)
    expect(env.api.handle('GET', path, {}, { userId: other.id }).members).toHaveLength(0)
    const rows = env.as('kefu1')('GET', '/admin/families', { keyword: '新打手27' })
    expect(rows.list[0].members[29].id).toBe(ids[27])
  })
})
