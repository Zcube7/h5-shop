import { beforeEach, describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { expectErr, setup } from './helpers.js'

const path = '/admin/users/perks'
const id = '10001'
const empty = { id, birthday: '', familyIds: [] }
let env

// 保留测试用户的订单和有效消费，只调节本轮测试的等级门槛。
function setLevel(level) {
  const { spent } = env.admin('GET', '/admin/users/detail', { id }).vip
  const vipThresholds = Array.from({ length: 6 }, (_, i) => spent + i + 1 - level)
  env.admin('POST', '/admin/settings', { vipThresholds })
}

describe('会员档案', () => {
  beforeEach(() => {
    env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
  })

  it('只有管理员可以读写，客服查看普通用户详情时也拿不到档案', () => {
    const profile = { ...empty, birthday: '12-01' }
    env.admin('POST', path, profile)
    for (const method of ['GET', 'POST']) {
      expectErr(() => env.shop(method, path, empty), ERR.UNAUTHORIZED)
      for (const account of ['kefu1', 'dashou1']) {
        expectErr(() => env.as(account)(method, path, empty), ERR.FORBIDDEN)
      }
      expectErr(() => env.admin(method, path, { ...empty, id: 'missing' }), ERR.NOT_FOUND)
    }
    const detail = env.as('kefu1')('GET', '/admin/users/detail', { id })
    expect(detail).not.toHaveProperty('birthday')
    expect(detail).not.toHaveProperty('familyIds')
    expect(env.admin('GET', path, { id })).toEqual(profile)
  })

  it('普通用户可登记闰日、清空生日，无效月日不覆盖已核实的记录', () => {
    expect(env.admin('GET', path, { id })).toEqual(empty)
    const profile = { ...empty, birthday: '02-29' }
    expect(env.admin('POST', path, profile)).toEqual(profile)
    for (const birthday of ['2-29', '02-30', '04-31', '13-01', '00-03', '01-00', '2020-01-02', ' 04-05', null]) {
      expectErr(() => env.admin('POST', path, { ...empty, birthday }), ERR.BAD_REQUEST)
    }
    env.api = env.make()
    expect(env.admin('GET', path, { id })).toEqual(profile)
    expect(env.admin('POST', path, empty)).toEqual(empty)
  })

  it('小窝先去重再按有效消费和最新门槛限制人数，忽略前端传入的等级', () => {
    const booster = env.staffOf('dashou1')
    const extra = Array.from({ length: 31 }, (_, n) => ({ ...booster, id: 'extra-' + n, username: 'extra' + n }))
    env.write('staff', [...env.read('staff'), ...extra])
    const ids = extra.map((s) => s.id)
    const limits = [0, 2, 4, 8, 14, 20, 30]
    expect(env.admin('GET', '/admin/users/overview').levels.map((v) => v.level)).toEqual([0, 1, 2, 3, 4, 5, 6])
    for (const [level, limit] of limits.entries()) {
      setLevel(level)
      const familyIds = ids.slice(0, limit)
      const input = { ...empty, familyIds: familyIds.concat(familyIds) }
      expect(env.admin('POST', path, input)).toEqual({ ...empty, familyIds })
      const oversized = { ...empty, vipLevel: 6, familyIds: ids.slice(0, limit + 1) }
      expectErr(() => env.admin('POST', path, oversized), ERR.BAD_REQUEST)
      expect(env.admin('GET', path, { id }).familyIds).toEqual(familyIds)
    }
  })

  it('只接受启用打手，停用不会删掉旧绑定，重新保存时要求调整', () => {
    setLevel(1)
    const boosterId = env.staffOf('dashou2').id
    const profile = { ...empty, familyIds: [boosterId] }
    env.admin('POST', path, profile)
    env.admin('POST', '/admin/staff/status', { id: boosterId, status: 'disabled' })
    for (const familyIds of [[boosterId], [env.staffOf('admin').id], [env.staffOf('kefu1').id], ['unknown'], 'invalid']) {
      expectErr(() => env.admin('POST', path, { id, birthday: '12-31', familyIds }), ERR.BAD_REQUEST)
    }
    expect(env.admin('GET', path, { id })).toEqual(profile)
    expect(env.admin('POST', path, empty)).toEqual(empty)
  })
})
