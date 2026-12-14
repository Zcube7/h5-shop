import { describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { flattenOptions, groupOptions, validateGroups } from '../src/admin/utils/goodsOptions.js'
import { buildCatalog } from '../src/mock/seed.js'
import { expectErr, setupDemoServices } from './helpers.js'

function fixture() {
  const env = setupDemoServices()
  const cs = env.as('kefu1')
  const booster = env.as('dashou1')
  const goods = cs('GET', '/admin/goods/detail', { id: 'g1007' })
  const save = (patch) => cs('POST', '/admin/goods/save', { ...goods, ...patch })
  return { ...env, cs, booster, goods, save }
}

const a = { id: 'p01', group: '基础', label: '一局', price: 2399, limit: 4, dailyLimit: 2, weeklyLimit: 3, minVip: 6, vipType: 'other' }
const b = { id: 'p02', group: '进阶', label: '一局', price: 3500 }

describe('商品管理', () => {
  it('分组编辑器保留所有预设的金额、限购、优惠类型与原始编号顺序', () => {
    const goods = buildCatalog().goods.filter((g) => g.options?.length)
    expect(goods.length).toBeGreaterThan(0)
    for (const g of goods) {
      const groups = groupOptions(g.options)
      expect(validateGroups(groups), g.id).toBe('')
      expect(flattenOptions(groups, g.options), g.id).toEqual(g.options)
    }
    const groups = groupOptions([a, b])
    groups.reverse()
    expect(flattenOptions(groups, [a, b]).map((o) => o.id)).toEqual(['p02', 'p01'])
  })

  it('客服可新增、编辑长图、改价、排序、上下架，管理员可继续编辑同一商品', () => {
    const { cs, admin, save } = fixture()
    const config = cs('GET', '/admin/goods/config')
    expect(Object.keys(config).sort()).toEqual(['categories', 'orderTypes'])
    expect(config.categories.some((c) => c.id === 'df-secret')).toBe(true)
    expect(config.orderTypes.length).toBeGreaterThan(0)
    expect(config.orderTypes.every((x) => !('ratio' in x))).toBe(true)
    const image = { url: 'data:image/webp;base64,YWJj', w: 900, h: 15000 }
    const added = save({ id: undefined, title: '机密新服务', poster: true, price: null, images: [image] })
    expect(added).toMatchObject({ poster: true, price: null, images: [image] })
    const { id } = added
    const changed = cs('POST', '/admin/goods/save', { ...added, price: 2010, image })
    expect(changed).toMatchObject({ id, image, price: 2010 })
    cs('POST', '/admin/goods/sort', { id, sort: 9800 })
    expect(cs('GET', '/admin/goods/list').list[0].id).toBe(id)
    for (const status of ['off', 'on']) {
      cs('POST', '/admin/goods/status', { ids: [id], status })
      expect(admin('GET', '/admin/goods/detail', { id })).toMatchObject({ status, sort: 9800, image })
    }
    const item = admin('GET', '/admin/goods/detail', { id })
    expect(admin('POST', '/admin/goods/save', { ...item, title: '重新命名' })).toMatchObject({ title: '重新命名', id })
  })

  it('客服不能删除商品、管理全局设置、卡密或分类，打手不能管理商品', () => {
    const { cs, booster, save, goods } = fixture()
    for (const [method, path] of [
      ['POST', 'goods/delete'], ['GET', 'settings'], ['POST', 'settings'], ['POST', 'categories/save'],
      ['GET', 'cards/list'], ['POST', 'cards/generate'], ['POST', 'dev/reset'],
    ]) expectErr(() => cs(method, '/admin/' + path, { ids: [goods.id] }), ERR.FORBIDDEN)
    expectErr(() => save({ deliver: { ...goods.deliver, orderType: 't2' } }), ERR.FORBIDDEN)
    for (const op of ['list', 'detail', 'config', 'sort', 'status', 'save', 'delete']) {
      const method = ['list', 'detail', 'config'].includes(op) ? 'GET' : 'POST'
      expectErr(() => booster(method, '/admin/goods/' + op, goods), ERR.FORBIDDEN)
    }
  })

  it('分组价位按顺序保存，改名和改价后保留编号，可切回单一售价', () => {
    const { save, goods, cs } = fixture()
    const g = save({ price: null, options: [a, b], minVip: 1, userLimit: 5, vipDiscount: false, vipType: 'fun' })
    expect(g).toMatchObject({ price: null, minVip: 1, userLimit: 5, vipDiscount: false, vipType: 'fun' })
    expect(g.options).toEqual([a, { ...b, limit: 0, dailyLimit: 0, weeklyLimit: 0, minVip: 0, vipType: '' }])
    const updated = cs('POST', '/admin/goods/save', { ...g, options: [b, { ...a, label: '组队', price: 2000 }] })
    expect(updated.options.map((o) => o.id)).toEqual(['p02', 'p01'])
    expect(cs('GET', '/admin/goods/list', { keyword: goods.id }).list[0]).toMatchObject({ price: null, optionCount: 2, minPrice: 2000 })
    expect(cs('POST', '/admin/goods/save', { ...updated, price: 3000, options: [] })).toMatchObject({ price: 3000, options: [] })
  })

  it('异常价位、购买限制、分组和排序不能写入', () => {
    const { cs, save, goods } = fixture()
    for (const patch of [
      { minVip: 7 }, { minVip: -1 }, { userLimit: 0.2 }, { userLimit: '2' }, { vipDiscount: 0 }, { vipType: '' }, { price: null },
      { options: '分组' }, { options: [a, a] }, { options: [a, { ...b, group: a.group }] },
      { options: Array.from({ length: 101 }, (_, i) => ({ ...a, id: 'id' + i, label: String(i) })) },
    ]) expectErr(() => save(patch), ERR.BAD_REQUEST)
    for (const patch of [
      { id: '' }, { id: 123 }, { group: 'x'.repeat(31) }, { label: '  ' }, { label: 'x'.repeat(61) }, { price: null },
      { price: -1 }, { price: 0 }, { price: 0.2 }, { price: '100' }, { limit: -1 }, { dailyLimit: 0.5 }, { weeklyLimit: -1 }, { minVip: 7 }, { vipType: 'bad' },
    ]) expectErr(() => save({ price: null, options: [{ ...a, ...patch }] }), ERR.BAD_REQUEST)
    expectErr(() => cs('POST', '/admin/goods/sort', { id: goods.id, sort: 1.5 }), ERR.BAD_REQUEST)
    expect(cs('GET', '/admin/goods/detail', { id: goods.id })).toEqual(goods)
  })

  it('只有管理员可改六档 VIP 门槛，仅接受递增的整数分', () => {
    const { admin, cs } = fixture()
    const update = (vipThresholds) => admin('POST', '/admin/settings', { vipThresholds })
    const good = [100, 200, 300, 400, 500, 600]
    expectErr(() => cs('POST', '/admin/settings', { vipThresholds: good }), ERR.FORBIDDEN)
    for (const v of [[1, 2, 3], [0, 1, 2, 3, 4, 5], [1, 2, 3, 4, 5, 5], [1, 2, 3, 4, 5, 5.5], null]) expectErr(() => update(v), ERR.BAD_REQUEST)
    expect(update(good).vipThresholds).toEqual(good)
    expect(admin('GET', '/admin/settings').vipThresholds).toEqual(good)
  })
})
