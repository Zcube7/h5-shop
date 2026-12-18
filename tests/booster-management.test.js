import { beforeEach, describe, expect, it } from 'vitest'
import { ApiError, ERR } from '../src/api/errors.js'
import { demoFormValues } from '../src/utils/demoForm.js'
import { expectErr, setup } from './helpers.js'

const path = '/admin/staff/booster'
const selfPath = '/admin/me/profile'
const profile = {
  name: '小禾', gender: 'female', rank: '技术A', bio: '喜欢语音组队。',
  avatar: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfkAAAAASUVORK5CYII=',
  games: ['df-war'],
}

describe('打手资料管理', () => {
  let env, cs
  const staff = (request, id) => request('GET', '/admin/staff/list').find((s) => s.id === id)
  const publicCard = (id) => env.shop('GET', '/boosters').find((s) => s.id === id)
  const choice = (id) => env.shop('GET', '/goods/detail', { id: 'g1010' }).boosters.find((s) => s.id === id)

  beforeEach(() => {
    env = setup({ catalog: 'new' })
    cs = env.as('kefu1')
    cs('GET', '/admin/staff/list')
  })

  it('客服新增默认启用且接单，刷新后两种后台角色、选人页、下单页读到同一份资料', () => {
    const added = cs('POST', path, profile)
    expect(added).toEqual({ id: expect.any(String), ...profile, online: true })
    const { id } = added
    env.api = env.make()
    for (const request of [cs, env.admin]) {
      expect(staff(request, id)).toMatchObject({ ...added, role: 'booster', status: 'active' })
    }
    const row = staff(cs, id)
    for (const key of ['username', 'password', 'salt', 'passwordHash', 'contact']) expect(row).not.toHaveProperty(key)
    const { games, ...display } = profile
    expect(publicCard(id)).toMatchObject({ ...display, categoryIds: games, status: 'available' })
    expect(choice(id)).toMatchObject({ id, name: profile.name, avatar: profile.avatar })
  })

  it('旧档案的年龄和城市不再返回给客服、管理员和买家，其他展示资料保留', () => {
    const { id } = cs('POST', path, profile)
    const rows = env.read('staff')
    Object.assign(rows.find((s) => s.id === id).profile, { age: 23, city: '长沙' })
    env.write('staff', rows)
    env.api = env.make()
    const { games, ...display } = profile
    for (const row of [staff(cs, id), staff(env.admin, id), publicCard(id)]) {
      expect(row).toMatchObject({ id, ...display })
      expect(row.games ?? row.categoryIds).toEqual(games)
      for (const key of ['age', 'city', 'profile']) expect(row).not.toHaveProperty(key)
    }
    expect(choice(id)).toEqual({ id, name: profile.name, family: false, avatar: profile.avatar, rank: profile.rank })
  })

  it('六档等级按指定顺序展示，可清空，旧的自定义等级不会被误换算', () => {
    const ranks = ['魔王', 'PRO', '顶级', '技术S', '技术A', '娱乐']
    const ids = [...ranks].reverse().map((rank) => cs('POST', path, { ...profile, name: rank, rank }).id)
    const selectedRanks = (list) => list.filter((b) => ids.includes(b.id)).map((b) => b.rank)
    expect(selectedRanks(env.shop('GET', '/boosters'))).toEqual(ranks)
    expect(selectedRanks(env.shop('GET', '/goods/detail', { id: 'g1010' }).boosters)).toEqual(ranks)
    const rows = env.read('staff')
    rows.find((s) => s.id === ids[0]).profile.rank = '旧等级'
    env.write('staff', rows)
    expect(publicCard(ids[0])).toMatchObject({ name: '娱乐', rank: '', bio: profile.bio })
    cs('POST', path, { id: ids[1], rank: '' })
    expect(staff(env.admin, ids[1]).rank).toBe('')
    expectErr(() => cs('POST', path, { id: ids[1], rank: '技术B' }), ERR.BAD_REQUEST)
  })

  it('新资料默认没有登录权限，只有管理员能单独开通打手工作台', () => {
    const { id } = cs('POST', path, profile)
    const { username, hasLogin } = staff(env.admin, id)
    expect(hasLogin).toBe(false)
    const password = 'test-only'
    const login = () => env.shop('POST', '/admin/login', { username, password })
    expectErr(login, ERR.BAD_REQUEST)
    expectErr(() => cs('POST', '/admin/staff/reset-password', { id, password }), ERR.FORBIDDEN)
    env.admin('POST', '/admin/staff/reset-password', { id, password })
    expect(staff(env.admin, id).hasLogin).toBe(true)
    expect(login()).toMatchObject({ id, role: 'booster', name: profile.name })
  })

  it('管理员和客服可接续编辑，未提交的信息保持原值，改名及清空头像不回写历史订单', () => {
    const { id } = env.admin('POST', path, { ...profile, online: false })
    expect(publicCard(id).status).toBe('offline')
    cs('POST', path, { id, online: true })
    const form = demoFormValues(env.shop('GET', '/goods/detail', { id: 'g1010' }).form)
    const order = env.create('g1010', 1, { preferredBoosterId: id, form })
    expect(order.preferredBooster).toMatchObject({ id, name: profile.name, family: false })
    const patch = { id, name: '新昵称', gender: '', avatar: '' }
    env.admin('POST', path, patch)
    env.api = env.make()
    expect(staff(cs, id)).toMatchObject({ ...profile, ...patch, online: true })
    expect(publicCard(id).avatar || '').toBe('')
    expect(choice(id).avatar || '').toBe('')
    expect(choice(id).name).toBe(patch.name)
    for (const saved of [
      env.shop('GET', '/orders/detail', { id: order.id }),
      env.admin('GET', '/admin/orders/detail', { id: order.id }),
    ]) expect(saved.preferredBooster).toEqual(order.preferredBooster)
  })

  it('预置打手也可改资料、清空演示字段、切换专区，不会修改账号或接单上限', () => {
    const before = env.staffOf('dashou1')
    const { id } = before
    expect(staff(cs, id).rank).toBe(publicCard(id).rank)
    cs('POST', path, { id, gender: '', rank: '', bio: '', games: ['df-war'] })
    env.api = env.make()
    expect(publicCard(id)).toMatchObject({ gender: '', rank: '', bio: '', categoryIds: ['df-war'] })
    expect(choice(id).name).toBe(before.name)
    const after = env.staffOf('dashou1')
    for (const field of ['username', 'salt', 'passwordHash', 'role', 'status', 'online', 'maxActive']) {
      expect(after[field]).toBe(before[field])
    }
  })

  it('打手从工作台分次更新本人资料，未提交的字段保留，刷新后后台和商城同步', () => {
    const booster = env.as('dashou1')
    const me = () => booster('GET', '/admin/booster/workbench').me
    const before = me()
    const { id } = env.staffOf('dashou1')
    const { name, avatar, gender, rank, bio, games } = profile
    expect(before).toMatchObject({ id, avatar: '', online: true })
    booster('POST', selfPath, { name, avatar, online: false })
    expect(me()).toMatchObject({ ...before, name, avatar, online: false, shift: 'break' })
    expect(publicCard(id).status).toBe('offline')

    booster('POST', selfPath, { gender, rank, bio, games, online: true })
    env.api = env.make()
    for (const row of [me(), staff(cs, id), staff(env.admin, id)]) {
      expect(row).toMatchObject({ id, ...profile, online: true })
    }
    expect(publicCard(id)).toMatchObject({ id, name, avatar, gender, rank, bio, categoryIds: games, status: 'available' })
    expect(choice(id)).toMatchObject({ id, name, avatar })
  })

  it('自助编辑仅限打手本人，拒绝指定账号、越权字段和无效资料，失败不改动任何打手', () => {
    const booster = env.as('dashou1')
    expectErr(() => env.shop('POST', selfPath, profile), ERR.UNAUTHORIZED)
    for (const request of [cs, env.admin]) expectErr(() => request('POST', selfPath, profile), ERR.FORBIDDEN)
    expectErr(() => booster('POST', path, { id: env.staffOf('dashou1').id, ...profile }), ERR.FORBIDDEN)
    const before = env.read('staff')
    for (const extra of [
      { id: env.staffOf('dashou1').id }, { id: env.staffOf('dashou2').id },
      { role: 'admin' }, { password: 'changed' }, { maxActive: 9 }, { city: '长沙' },
    ]) expectErr(() => booster('POST', selfPath, { name: '改名', ...extra }), ERR.FORBIDDEN)
    for (const bad of [{ games: [] }, { avatar: 'https://example.com/p.png' }, { gender: 'unknown' }, { name: '  ' }]) {
      expectErr(() => booster('POST', selfPath, { bio: '无效修改', ...bad }), ERR.BAD_REQUEST)
    }
    expect(env.read('staff')).toEqual(before)
  })

  it('未登录和打手不能使用员工管理接口，客服不能编辑其他角色或停用员工，管理员编辑也不会解除停用', () => {
    expectErr(() => env.shop('POST', path, profile), ERR.UNAUTHORIZED)
    expectErr(() => env.as('dashou1')('POST', path, profile), ERR.FORBIDDEN)
    const { id } = env.admin('POST', path, profile)
    env.admin('POST', '/admin/staff/status', { id, status: 'disabled' })
    const before = env.read('staff')
    for (const target of [env.staffOf('admin').id, env.staffOf('kefu2').id, id]) {
      expect(() => cs('POST', path, { id: target, name: '改名' })).toThrow(ApiError)
    }
    expect(env.read('staff')).toEqual(before)
    env.admin('POST', path, { id, name: '已停用' })
    expect(staff(env.admin, id)).toMatchObject({ name: '已停用', status: 'disabled' })
    expect(staff(cs, id)).toBeUndefined()
    expect(publicCard(id)).toBeUndefined()
  })

  it('拒绝越权字段、无效资料和非图片头像，失败后不新建也不部分更新', () => {
    const { id } = env.admin('POST', path, profile)
    const before = env.read('staff')
    for (const extra of [
      { role: 'admin' }, { password: 'changed' }, { username: 'other' }, { status: 'disabled' }, { maxActive: 7 },
      { age: 23 }, { city: '长沙' },
    ]) {
      expectErr(() => cs('POST', path, { ...profile, name: '越权新增', ...extra }), ERR.FORBIDDEN)
      for (const request of [cs, env.admin]) {
        expectErr(() => request('POST', path, { id, name: '越权修改', ...extra }), ERR.FORBIDDEN)
      }
    }
    for (const bad of [
      { name: '  ' }, { gender: 'unknown' }, { online: 'false' }, { rank: '巅峰' },
      { games: [] }, { games: ['df-war', 'missing'] },
      { avatar: 'https://example.com/avatar.png' }, { avatar: 'data:image/svg+xml;base64,PHN2Zy8+' },
      { avatar: 'data:image/png;base64,%%%' }, { avatar: { url: profile.avatar } },
    ]) expectErr(() => cs('POST', path, { id, rank: 'PRO', ...bad }), ERR.BAD_REQUEST)
    expect(env.read('staff')).toEqual(before)
  })
})
