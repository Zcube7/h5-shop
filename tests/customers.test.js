// 顾客名册：权限、校验、关联，以及名册等级作为 VIP 保底在各处生效。
import { beforeEach, describe, expect, it } from 'vitest'
import { FAMILY_SIZES } from '../src/constants/vip.js'
import { expectErr, setup } from './helpers.js'

let env
const ME = '10001' // 演示商城里的当前买家
beforeEach(() => {
  env = setup({ catalog: 'new' })
  env.admin('GET', '/admin/me') // 第一次请求时生成演示数据
})
const add = (kookName, vipFloor, extra = {}) => env.admin('POST', '/admin/customers/save', { kookName, kookTag: '', vipFloor, note: '', ...extra })
const link = (c, userId) => env.admin('POST', '/admin/customers/link', { id: c.id, fromUserId: c.userId, updatedAt: c.updatedAt, userId })
const userRow = (id) => env.admin('GET', '/admin/users/list', { size: 100 }).list.find((u) => u.id === id)
const serviceGoods = () => env.read('goods').find((g) => g.deliver?.mode === 'service' && g.status === 'on')

describe('名册接口', () => {
  it('只有管理员能用；未核对 ID 不得新建同名顾客，等级 0～6', () => {
    const cs = env.as('kefu1')
    for (const [method, path] of [['GET', '/admin/customers/list'], ['POST', '/admin/customers/save'], ['POST', '/admin/customers/link'], ['POST', '/admin/customers/delete']]) {
      expectErr(() => cs(method, path, {}), 403)
    }
    const c = add(' 虎尊 ', 6, { kookTag: '𝒗6 ⋆ 玩神' })
    expect(c).toMatchObject({ kookName: '虎尊', vipFloor: 6, vipName: 'VIP6', userId: expect.any(String), user: { nickname: '虎尊' }, source: '后台新增' })
    expectErr(() => add('虎尊', 1), 409)
    expectErr(() => add('', 1), 400)
    expectErr(() => add('新顾客', 7), 400)
    expectErr(() => add('新顾客', -1), 400)
    const list = env.admin('GET', '/admin/customers/list', {})
    expect(list.summary).toEqual({ total: 1, vip: 1, linked: 1 })
    expect(env.admin('GET', '/admin/customers/list', { kind: 'regular' }).total).toBe(0)
  })

  it('顾客概览对未注册与注册顾客统一计数；合并空档案不重复计', () => {
    expect(env.admin('GET', '/admin/users/overview').roster).toEqual({ total: 0, linked: 0, pending: 0, pendingVip: 0, byLevel: [0, 0, 0, 0, 0, 0, 0] })
    const top = add('虎尊', 6)
    add('板板甲', 0)
    add('板板乙', 0)
    add('小帅', 3)
    link(top, ME)
    const ov = env.admin('GET', '/admin/users/overview')
    expect(ov.roster).toEqual({ total: 4, linked: 4, pending: 0, pendingVip: 0, byLevel: [0, 0, 0, 0, 0, 0, 0] })
    expect(ov.managedCount).toBe(3)
    expect(env.admin('GET', '/admin/users/list', { kind: 'managed' }).total).toBe(3)
    expect(env.admin('GET', '/admin/users/list', { kind: 'pending' }).total).toBe(4)
    expect(ov.levels.reduce((n, l) => n + l.users, 0)).toBe(ov.totalUsers)
    expect(ov.totalUsers).toBe(env.read('users').length)
  })

  it('新建的未注册档案只影响自己', () => {
    add('板板甲', 0)
    add('大客户', 5)
    expect(env.read('users').filter(u => !u.managed).every((u) => !u.vipFloor)).toBe(true)
    expect(env.read('users').filter(u => u.managed).map(u => u.vipFloor)).toEqual([0, 5])
  })
})

describe('名册等级作为 VIP 保底', () => {
  it('关联后零消费也按保底等级：用户列表、详情、商城我的、预约报价、小家庭名额；取消保底后恢复', () => {
    const before = env.shop('GET', '/user/profile').vip.level
    expect(before).toBeLessThan(6)
    const c = add('虎尊', 6)
    const current = link(c, ME)
    expect(userRow(ME)).toMatchObject({ vipLevel: 6, vipFloored: true })
    const detail = env.admin('GET', '/admin/users/detail', { id: ME })
    expect(detail.vip).toMatchObject({ level: 6, floor: 6 })
    expect(detail.roster).toMatchObject({ kookName: '虎尊', vipFloor: 6 })
    // 客服能看到等级，但看不到名册信息。
    expect(env.as('kefu1')('GET', '/admin/users/detail', { id: ME }).roster).toBeNull()
    expect(env.shop('GET', '/user/profile').vip.level).toBe(6)
    expect(env.shop('GET', '/goods/detail', { id: serviceGoods().id }).vip.level).toBe(6)
    expect(env.shop('GET', '/user/vip-family').limit).toBe(FAMILY_SIZES[6])
    expect(env.admin('GET', '/admin/users/overview').levels.find((l) => l.level === 6).users).toBeGreaterThanOrEqual(1)

    expectErr(() => link(current, ''), 409)
    add('虎尊', 0, { id: c.id, userId: ME, updatedAt: current.updatedAt })
    expect(env.shop('GET', '/user/profile').vip.level).toBe(before)
    expect(userRow(ME).vipFloored).toBe(false)
  })

  it('消费等级高于保底时取消费等级；已注册不能删除，编辑可取消保底', () => {
    const rich = env.admin('GET', '/admin/users/list', { orderBy: 'spent', order: 'desc', size: 1 }).list[0]
    expect(rich.vipLevel).toBeGreaterThan(1)
    const low = add('老顾客', 1)
    link(low, rich.id)
    expect(userRow(rich.id)).toMatchObject({ vipLevel: rich.vipLevel, vipFloored: false })
    const result = env.as('kefu1')('GET', '/admin/assisted/customers', { keyword: rich.nickname })
    expect(result.list.find(c => c.userId === rich.id)).toMatchObject({ kookName: '老顾客', vipName: 'VIP' + rich.vipLevel })

    const c = add('虎尊', 6)
    const current = link(c, ME)
    expect(env.shop('GET', '/user/profile').vip.level).toBe(6)
    expectErr(() => env.admin('POST', '/admin/customers/delete', current), 409)
    add('虎尊', 0, { id: c.id, userId: ME, updatedAt: current.updatedAt })
    expect(env.read('users').find((u) => u.id === ME).vipFloor).toBe(0)
    expect(env.shop('GET', '/user/profile').vip.level).toBeLessThan(6)
  })

  it('一位买家只能关联一条名册；修改已关联名册的等级会同步保底', () => {
    const a = add('甲', 2)
    const b = add('乙', 3)
    const current = link(a, ME)
    expectErr(() => link(b, ME), 409)
    expectErr(() => link(b, 'nobody'), 404)
    env.admin('POST', '/admin/customers/save', { ...current, kookName: '甲', kookTag: '', vipFloor: 6, note: '' })
    expect(env.read('users').find((u) => u.id === ME).vipFloor).toBe(6)
    const list = env.admin('GET', '/admin/customers/list', { linked: 'yes', keyword: ME })
    expect(list.list).toHaveLength(1)
    expect(list.list[0].user).toMatchObject({ id: ME })
    expect(env.admin('GET', '/admin/customers/list', { keyword: ME }).total).toBe(1)
  })
})
