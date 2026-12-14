import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { getBoosters, getGoodsFeed } from '../src/api/goods.js'
import { get } from '../src/api/request.js'
import { demoFormValues } from '../src/utils/demoForm.js'
import { matchesBoosterName } from '../src/utils/orderBoosters.js'
import { expectErr, setup } from './helpers.js'

vi.mock('../src/api/request.js', () => ({ get: vi.fn() }))

describe('下单和派单的打手昵称搜索', () => {
  const names = ['夜神', '夜猫Cloud', '阿强']
  const find = (keyword) => names.filter((name) => matchesBoosterName(name, keyword))

  it('输入部分昵称即可匹配，忽略首尾空格和英文大小写', () => {
    expect(find(' 夜 ')).toEqual(['夜神', '夜猫Cloud'])
    expect(find('猫CLO')).toEqual(['夜猫Cloud'])
    expect(find('强')).toEqual(['阿强'])
  })

  it('搜索无结果时返回空列表，清空后恢复原顺序', () => {
    expect(find('小鹿')).toEqual([])
    expect(find('  ')).toEqual(names)
    expect(find('')).toEqual(names)
  })
})

describe('商城选人', () => {
  let env
  const roster = () => env.shop('GET', '/boosters')
  const selected = (id) => roster().find((b) => b.id === id)
  const feed = (boosterId, categoryId) => env.shop('GET', '/goods/feed', { boosterId, categoryId })
  const offered = (id) => env.shop('GET', '/goods/detail', { id }).boosters.map((b) => b.id)

  beforeEach(() => {
    env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    get.mockImplementation(async (path, data) => env.shop('GET', path, data))
  })

  it('只返回打手公开资料，展示实际昵称，空闲优先，后台新增员工不虚构个人资料', async () => {
    const list = await getBoosters()
    const staff = env.read('staff').filter((s) => s.role === 'booster')
    expect(list).toHaveLength(6)
    expect(list.map((b) => b.status)).toEqual(['available', 'available', 'available', 'available', 'offline', 'offline'])
    for (const gender of ['male', 'female']) {
      const group = list.filter((b) => b.gender === gender)
      expect(group).toHaveLength(3)
      expect(group.filter((b) => b.status === 'available')).toHaveLength(2)
    }
    for (const b of list) {
      const s = staff.find((s) => s.id === b.id)
      expect(b).toEqual({
        id: s.id, name: s.name, platform: 'PC', categoryIds: s.games, family: false,
        gender: expect.any(String), status: expect.any(String),
        rank: expect.stringMatching(/\S/), bio: expect.stringMatching(/\S/),
      })
    }
    const extra = env.admin('POST', '/admin/staff/save', {
      username: 'new_player', password: 'secret123', role: 'booster', name: '小南', contact: '私人联系', games: ['df-war'],
    })
    expect(selected(extra.id)).toEqual({
      id: extra.id, name: '小南', platform: 'PC', categoryIds: ['df-war'], family: false,
      gender: '', rank: '', bio: '', status: 'offline',
    })
    for (const id of [extra.id, env.staffOf('kefu1').id, env.staffOf('admin').id, 'unknown']) expect(feed(id).total).toBe(0)
  })

  it('打手和专区共同筛选后分页，卡片保留最低价，未擅长的玩法不返回商品', async () => {
    const boosterId = env.staffOf('dashou1').id
    const first = await getGoodsFeed({ boosterId, size: 50 })
    const last = await getGoodsFeed({ boosterId, size: 50, page: 2 })
    expect(first.hasMore).toBe(true)
    expect(last.hasMore).toBe(false)
    const all = first.list.concat(last.list)
    expect(new Set(all.map((g) => g.id)).size).toBe(first.total)
    expect(new Set(all.map((g) => g.categoryId))).toEqual(new Set(selected(boosterId).categoryIds))
    expect(all.every((g) => g.deliverMode === 'service' && g.minPrice > 0)).toBe(true)
    const page = await getGoodsFeed({ boosterId, categoryId: 'df-top', page: 2, size: 1 })
    const top = all.filter((g) => g.categoryId === 'df-top')
    expect(page).toMatchObject({ total: top.length, list: [top[1]] })
    expect(top[0]).toMatchObject({ id: 'top-01', price: null, minPrice: 11800 })
    expect((await getGoodsFeed({ boosterId, sectionId: 'warfare' })).total).toBe(0)
    expect(feed(boosterId, 'df-trio').total).toBe(0)
  })

  it('满单、休息、切换玩法及停用后，打手列表、商品、意向下单同步校验', () => {
    const s = env.admin('GET', '/admin/staff/list').find((s) => s.username === 'dashou1')
    const setStatus = (data) => env.as('dashou1')('POST', '/admin/me/status', data)
    env.admin('POST', '/admin/staff/save', { ...s, maxActive: s.active })
    expect(selected(s.id).status).toBe('busy')
    expect(feed(s.id).total).toBe(0)
    expect(offered('top-01')).not.toContain(s.id)
    expectErr(() => env.create('top-01', 1, { preferredBoosterId: s.id, optionId: 'p04' }), ERR.STATE)

    env.admin('POST', '/admin/staff/save', { ...s, name: '新昵称' })
    setStatus({ online: false })
    expect(selected(s.id)).toMatchObject({ name: '新昵称', status: 'offline' })
    expect(feed(s.id).total).toBe(0)
    setStatus({ online: true, games: ['df-war'] })
    expect(selected(s.id)).toMatchObject({ status: 'available', categoryIds: ['df-war'] })
    expect(offered('top-01')).not.toContain(s.id)
    expect(offered('g1010')).toContain(s.id)
    expect(feed(s.id).list[0]).toMatchObject({ id: 'g1010', minPrice: 3200 })
    const form = demoFormValues(env.shop('GET', '/goods/detail', { id: 'g1010' }).form)
    expect(env.create('g1010', 1, { preferredBoosterId: s.id, form }).preferredBooster).toEqual({ id: s.id, name: '新昵称', family: false })
    env.admin('POST', '/admin/staff/status', { id: s.id, status: 'disabled' })
    expect(selected(s.id)).toBeUndefined()
    expect(feed(s.id).total).toBe(0)
  })

  it('隐藏、下架、删除、未定价及非真人服务均不计入可选专区，缺少服务的打手不显示', () => {
    const { id } = env.staffOf('dashou1')
    env.as('dashou1')('POST', '/admin/me/status', { games: ['df-peak', 'df-blast', 'df-trio', 'df-war'] })
    const category = env.shop('GET', '/categories').find((c) => c.id === 'df-peak')
    env.admin('POST', '/admin/categories/save', { ...category, visible: false })
    env.admin('POST', '/admin/goods/status', { ids: ['blast-01'], status: 'off' })
    env.admin('POST', '/admin/goods/delete', { ids: ['trio-01'] })
    expect(selected(id).categoryIds).toEqual(['df-war'])
    const item = env.admin('GET', '/admin/goods/detail', { id: 'blast-01' })
    env.admin('POST', '/admin/goods/save', { ...item, status: 'on', options: [], price: null })
    env.admin('POST', '/admin/goods/save', {
      title: '人工发货', categoryId: 'df-blast', price: 5000, limit: 1, image: item.image,
      deliver: { mode: 'manual', fields: ['单号'], form: [{ label: '区服', required: true, visible: 'staff' }] },
    })
    expect(feed(undefined, 'df-blast').total).toBe(2)
    expect(feed(id).list.map((g) => g.id)).toEqual(['g1010', 'g1011', 'g1012'])
    env.admin('POST', '/admin/goods/status', { ids: ['g1010', 'g1011', 'g1012'], status: 'off' })
    expect(selected(id)).toBeUndefined()
    expect(feed(id).total).toBe(0)
  })

  it('小窝标识按当前用户和实时等级显示，等级下降后同步更新', () => {
    const id = '10001'
    const booster = env.staffOf('dashou5')
    const { spent } = env.admin('GET', '/admin/users/detail', { id }).vip
    const thresholds = Array.from({ length: 6 }, (_, i) => spent + i)
    env.admin('POST', '/admin/settings', { vipThresholds: thresholds })
    env.admin('POST', '/admin/users/perks', { id, familyIds: [booster.id], birthday: '' })
    expect(selected(booster.id).family).toBe(true)
    const other = env.api.handle('GET', '/boosters', {}, { userId: '10002' })
    expect(other.find((b) => b.id === booster.id).family).toBe(false)
    env.admin('POST', '/admin/settings', { vipThresholds: thresholds.map((n) => n + 1) })
    expect(selected(booster.id).family).toBe(false)
  })
})
