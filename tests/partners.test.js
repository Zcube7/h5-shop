import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { PREFIX } from '../src/mock/db.js'
import { dropPartnerLinks, partnerOf, partnerRoutes } from '../src/mock/partners.js'
import { expectErr, setup } from './helpers.js'

const base = '/admin/booster/partner'
const ids = (people) => people.map((p) => p.id)

describe('打手固排', () => {
  let env, ctx, a, b, c, d
  function member(username) {
    const request = env.as(username)
    const post = (action, boosterId, extra) => request('POST', base + '/' + action, { boosterId, ...extra })
    return {
      id: env.staffOf(username).id,
      get: (query) => request('GET', base, query),
      invite: (target) => post('invite', target),
      respond: (sender, accept) => post('respond', sender, { accept }),
      cancel: (target) => post('cancel', target),
      unbind: (target) => post('unbind', target),
    }
  }

  beforeEach(() => {
    env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    ctx = { load: (key) => env.read(key) || [], save: env.write }
    a = member('dashou1')
    b = member('dashou2')
    c = member('dashou3')
    d = member('dashou4')
  })

  it.each(['admin', 'kefu1'])('%s 的打手列表和派单台同步展示双方固排，保留休息中的搭档', (username) => {
    const request = env.as(username)
    const readers = [
      () => request('GET', '/admin/staff/list', { role: 'booster' }),
      () => request('GET', '/admin/workbench/cs').boosters,
    ]
    const reads = vi.spyOn(env.storage, 'getItem')
    function check(bound) {
      for (const read of readers) {
        reads.mockClear()
        const rows = read()
        expect(reads.mock.calls.filter(([key]) => key === PREFIX + 'partners')).toHaveLength(1)
        const first = rows.find((s) => s.id === a.id)
        const second = rows.find((s) => s.id === b.id)
        expect(first.partner).toEqual(bound ? { id: b.id, name: second.name } : null)
        expect(second.partner).toEqual(bound ? { id: a.id, name: first.name } : null)
        expect(rows.find((s) => s.id === c.id).partner).toBeNull()
        if (bound) expect(second).toMatchObject({ name: '休息中的搭档', online: false })
      }
    }
    check(false)
    a.invite(b.id)
    check(false)
    b.respond(a.id, true)
    env.admin('POST', '/admin/staff/booster', { id: b.id, name: '休息中的搭档', online: false })
    check(true)
    b.unbind(a.id)
    check(false)
  })

  it('商城与其他打手无法查询配对，停用后派单台不再显示原搭档', () => {
    a.invite(b.id)
    b.respond(a.id, true)
    const other = env.as('dashou4')
    for (const path of ['/admin/staff/list', '/admin/workbench/cs']) expectErr(() => other('GET', path), ERR.FORBIDDEN)
    expect(other('GET', '/admin/booster/hall', { boosterId: a.id }).partner).toBeNull()
    const roster = env.shop('GET', '/boosters')
    const choices = env.shop('GET', '/goods/detail', { id: 'secret-01' }).boosters
    for (const list of [roster, choices]) {
      expect(ids(list)).toEqual(expect.arrayContaining([a.id, b.id]))
      for (const person of list) expect(person).not.toHaveProperty('partner')
    }
    env.admin('POST', '/admin/staff/status', { id: b.id, status: 'disabled' })
    const staff = env.admin('GET', '/admin/staff/list')
    expect(staff.find((s) => s.id === b.id).partner).toBeNull()
    const board = env.as('kefu1')('GET', '/admin/workbench/cs')
    expect(board.boosters.find((s) => s.id === a.id).partner).toBeNull()
    expect(ids(board.boosters)).not.toContain(b.id)
  })

  it('所有接口只对登录打手开放，候选人仅返回公开资料，休息中可以收邀请', () => {
    for (const action of ['', '/invite', '/respond', '/cancel', '/unbind']) {
      const method = action ? 'POST' : 'GET'
      expectErr(() => env.shop(method, base + action), ERR.UNAUTHORIZED)
      expectErr(() => env.admin(method, base + action), ERR.FORBIDDEN)
      expectErr(() => env.as('kefu1')(method, base + action), ERR.FORBIDDEN)
    }
    const profile = env.admin('POST', '/admin/staff/booster', { name: '仅展示', games: ['df-war'] })
    env.admin('POST', '/admin/staff/status', { id: d.id, status: 'disabled' })
    const { candidates } = a.get()
    for (const person of candidates) expect(Object.keys(person).sort()).toEqual(['avatar', 'id', 'name', 'online', 'rank'])
    for (const id of [profile.id, d.id, env.staffOf('kefu1').id, env.staffOf('admin').id, 'missing']) {
      expect(ids(candidates)).not.toContain(id)
      expectErr(() => a.invite(id), ERR.STATE)
    }
    expect(ids(candidates)).not.toContain(a.id)
    expect(a.invite(c.id).outgoing).toEqual([candidates.find((p) => p.id === c.id)])
    expect(c.respond(a.id, true).partner.id).toBe(a.id)
    expect(a.get().partner).toMatchObject({ id: c.id, online: false })
  })

  it('禁止自邀、重复或反向邀请，只有收件人能回应，只有发起人能撤回', () => {
    for (const id of [undefined, '', 3, a.id]) expectErr(() => a.invite(id), ERR.BAD_REQUEST)
    a.invite(b.id)
    const before = env.read('partners')
    expectErr(() => b.respond(a.id, 'false'), ERR.BAD_REQUEST)
    for (const action of [() => a.invite(b.id), () => b.invite(a.id), () => a.respond(b.id, true), () => b.cancel(a.id), () => c.respond(a.id, true)]) {
      expectErr(action, ERR.STATE)
    }
    expect(env.read('partners')).toEqual(before)
    expect(b.respond(a.id, false).incoming).toEqual([])
    expect(a.get().outgoing).toEqual([])
    expect(a.get().partner).toBeNull()
    a.invite(b.id)
    expect(a.cancel(b.id).outgoing).toEqual([])
    expectErr(() => b.respond(a.id, true), ERR.STATE)
    expect(ids(b.get().candidates)).toContain(a.id)
  })

  it('接受邀请后互为唯一固排，清除双方其他邀请，保留无关邀请且第三人不能查配对', () => {
    a.invite(b.id)
    a.invite(c.id)
    d.invite(a.id)
    c.invite(b.id)
    b.invite(d.id)
    c.invite(d.id)
    expect(b.respond(a.id, true)).toMatchObject({ partner: { id: a.id }, incoming: [], outgoing: [], candidates: [] })
    env.api = env.make()
    expect(a.get()).toMatchObject({ partner: { id: b.id }, incoming: [], outgoing: [], candidates: [] })
    expect(partnerOf(ctx, a.id)).toEqual(a.get().partner)
    expect(partnerOf(ctx, b.id)).toEqual(b.get().partner)
    expect(Object.keys(a.get().partner).sort()).toEqual(['avatar', 'id', 'name', 'online', 'rank'])
    const third = c.get({ boosterId: a.id })
    expect(third).toMatchObject({ partner: null, incoming: [], outgoing: [{ id: d.id }] })
    expect(ids(d.get().incoming)).toEqual([c.id])
    for (const id of [a.id, b.id]) expect(ids(third.candidates)).not.toContain(id)
    expectErr(() => c.respond(a.id, true), ERR.STATE)
    expectErr(() => c.invite(b.id), ERR.STATE)
    expectErr(() => a.invite(d.id), ERR.STATE)
    expectErr(() => d.unbind(b.id), ERR.STATE)
    expect(a.get().partner.id).toBe(b.id)
  })

  it('任一方可解绑，旧请求不能解除新固排，解绑不影响已派订单', () => {
    const orders = env.read('orders')
    a.invite(b.id)
    b.respond(a.id, true)
    expect(a.unbind(b.id).partner).toBeNull()
    expect(b.get().partner).toBeNull()
    c.invite(a.id)
    a.respond(c.id, true)
    expectErr(() => a.unbind(b.id), ERR.STATE)
    expectErr(() => b.unbind(a.id), ERR.STATE)
    expectErr(() => a.unbind(), ERR.BAD_REQUEST)
    expect(a.get().partner.id).toBe(c.id)
    expect(a.unbind(c.id).partner).toBeNull()
    expect(partnerOf(ctx, c.id)).toBeNull()
    expect(env.read('orders')).toEqual(orders)
  })

  it('昵称、等级和状态跟随员工资料更新，停用后双方的有效队友均为空', () => {
    a.invite(b.id)
    b.respond(a.id, true)
    env.admin('POST', '/admin/staff/booster', { id: b.id, name: '新昵称', rank: '技术S', online: false })
    expect(a.get().partner).toEqual({ id: b.id, name: '新昵称', rank: '技术S', online: false, avatar: '' })
    env.admin('POST', '/admin/staff/status', { id: b.id, status: 'disabled' })
    expect(partnerOf(ctx, b.id)).toBeNull()
    expect(partnerOf(ctx, a.id)).toBeNull()
    expect(a.get().partner).toBeNull()
    expect(ids(a.get().candidates)).not.toContain(b.id)
    env.admin('POST', '/admin/staff/status', { id: b.id, status: 'active' })
    expect(a.get().partner).toBeNull()
    expect(ids(a.get().candidates)).toContain(b.id)
    a.invite(c.id)
    expect(c.respond(a.id, true).partner.id).toBe(a.id)
  })

  it('转岗再转回打手时，旧邀请和旧固排均不恢复', () => {
    const record = env.admin('GET', '/admin/staff/list').find((s) => s.id === b.id)
    const changeRole = (role) => env.admin('POST', '/admin/staff/save', { ...record, role })
    a.invite(b.id)
    changeRole('cs')
    expect(ids(a.get().candidates)).not.toContain(b.id)
    changeRole('booster')
    expect(a.get().outgoing).toEqual([])
    a.invite(b.id)
    b.respond(a.id, true)
    changeRole('cs')
    changeRole('booster')
    expect(a.get().partner).toBeNull()
    expect(ids(a.get().candidates)).toContain(b.id)
  })

  it('仅成功解除现有固排时通知清理组队报名，取消邀请或重复解绑不会误清', () => {
    const onUnbind = vi.fn()
    const unbind = partnerRoutes(ctx, onUnbind)['POST ' + base + '/unbind']
    a.invite(b.id)
    dropPartnerLinks(ctx, b.id, onUnbind)
    expect(a.get().outgoing).toEqual([])
    expect(onUnbind).not.toHaveBeenCalled()
    a.invite(b.id)
    b.respond(a.id, true)
    unbind({ boosterId: a.id }, { me: b })
    expectErr(() => unbind({ boosterId: a.id }, { me: b }), ERR.STATE)
    expect(onUnbind).toHaveBeenCalledTimes(1)
    expect(onUnbind).toHaveBeenCalledWith(ctx, [b.id, a.id])
  })
})
