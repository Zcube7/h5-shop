import { beforeEach, describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { demoFormValues } from '../src/utils/demoForm.js'
import { expectErr, setup } from './helpers.js'

describe('三角洲行动商城目录', () => {
  let env
  const feed = (params) => env.shop('GET', '/goods/feed', { size: 50, ...params })
  const detail = (id) => env.shop('GET', '/goods/detail', { id })

  beforeEach(() => {
    env = setup({ catalog: 'new' })
  })

  it('烽火地带的五个子玩法按指定顺序展示，全面战场直接展示商品', () => {
    const categories = env.shop('GET', '/categories')
    expect(categories).toMatchObject([
      { id: 'df-secret', name: '烽火地带 · 机密', sectionId: 'operations', sectionName: '烽火地带', label: '机密' },
      { id: 'df-top', name: '烽火地带 · 绝密', sectionId: 'operations', sectionName: '烽火地带', label: '绝密' },
      { id: 'df-peak', name: '烽火地带 · 纵横巅峰赛', sectionId: 'operations', sectionName: '烽火地带', label: '纵横巅峰赛' },
      { id: 'df-blast', name: '烽火地带 · 黑潮爆破', sectionId: 'operations', sectionName: '烽火地带', label: '黑潮爆破' },
      { id: 'df-trio', name: '烽火地带 · 三三', sectionId: 'operations', sectionName: '烽火地带', label: '三三' },
      { id: 'df-war', name: '全面战场', sectionId: 'warfare', sectionName: '全面战场', label: '全面战场' },
    ])
    const first = feed({ size: 100 })
    const last = feed({ page: 2, size: 100 })
    expect(first).toMatchObject({ total: 71, size: 50, hasMore: true })
    expect(first.list).toHaveLength(50)
    expect(last.hasMore).toBe(false)
    const all = [...first.list, ...last.list]
    expect(all).toHaveLength(first.total)
    expect(new Set(all.map((g) => g.id)).size).toBe(first.total)
    expect(all.every((g) => g.deliverMode === 'service')).toBe(true)
    expect(new Set(all.map((g) => g.categoryId))).toEqual(new Set(categories.map((c) => c.id)))
    expect(all.filter((g) => !g.poster).map((g) => g.id)).toEqual(['g1010', 'g1011', 'g1012'])
  })

  it('全部预置商品都有正整数销量，商城和后台显示一致', () => {
    const admin = env.admin('GET', '/admin/goods/list', { size: 100 })
    expect(admin.list).toHaveLength(72)
    const sales = new Map(admin.list.map((g) => [g.id, g.sales]))
    for (const n of sales.values()) expect(Number.isInteger(n) && n > 0).toBe(true)
    for (const g of [...feed().list, ...feed({ page: 2 }).list]) expect(g.sales).toBe(sales.get(g.id))
  })

  it('按玩法和子分类筛选后，商品不会跨区，分页总数按筛选结果计算', () => {
    const first = feed({ sectionId: 'operations' })
    const last = feed({ sectionId: 'operations', page: 2 })
    const operations = first.list.concat(last.list)
    expect(operations).toHaveLength(first.total)
    const warfare = feed({ sectionId: 'warfare' })
    expect(new Set(operations.map((g) => g.categoryId))).toEqual(new Set(['df-secret', 'df-top', 'df-peak', 'df-blast', 'df-trio']))
    expect(warfare.list.map((g) => g.id)).toEqual(feed({ categoryId: 'df-war' }).list.map((g) => g.id))
    expect(feed({ sectionId: 'warfare', categoryId: 'df-secret' }).total).toBe(0)
    expect(operations.length + warfare.total).toBe(feed().total)
    const secret = operations.filter((g) => g.categoryId === 'df-secret')
    const page = feed({ categoryId: 'df-secret', page: 2, size: 1 })
    expect(page.total).toBe(secret.length)
    expect(page.list.map((g) => g.id)).toEqual([secret[1].id])
    expect(detail('g1011')).toMatchObject({ categoryId: 'df-war', unit: '局', price: 1800 })
  })

  it.each([
    ['纵横巅峰赛', 'df-peak'],
    ['黑潮爆破', 'df-blast'],
    ['三三', 'df-trio'],
  ])('%s 只有一件海报商品，定价后下单直接进入待派单，派单台能找到对应打手', (label, categoryId) => {
    const { list } = feed({ sectionId: 'operations', categoryId })
    expect(list).toMatchObject([{ categoryId, poster: true, price: null }])
    const item = env.admin('GET', '/admin/goods/detail', { id: list[0].id })
    env.admin('POST', '/admin/goods/save', { ...item, options: [], price: 2800 })
    const goods = detail(list[0].id)
    expect(goods).toMatchObject({ categoryId, categoryName: `烽火地带 · ${label}`, onSale: true, deliverMode: 'service' })
    const order = env.create(goods.id, goods.min, { form: demoFormValues(goods.form) })
    expect(order).toMatchObject({ status: 'dispatching', offlineService: true, paidAt: null, amount: 2800 * goods.min })
    expectErr(() => env.pay(order.id), ERR.STATE)

    const board = env.as('kefu1')('GET', '/admin/workbench/cs')
    expect(board.columns.dispatching.find((o) => o.id === order.id)?.goods.categoryId).toBe(categoryId)
    expect(board.boosters.some((b) => b.games.includes(categoryId) && b.gameNames.includes(label))).toBe(true)
  })

  it('固定玩法不能新增、改名、删除或重排', () => {
    const id = 'df-peak'
    expectErr(() => env.admin('POST', '/admin/categories/save', { name: '其他游戏' }), ERR.BAD_REQUEST)
    expectErr(() => env.admin('POST', '/admin/categories/save', { id, name: '其他玩法' }), ERR.BAD_REQUEST)
    expectErr(() => env.admin('POST', '/admin/categories/delete', { id }), ERR.STATE)
    expectErr(() => env.admin('POST', '/admin/categories/move', { id, dir: -1 }), ERR.STATE)
  })

  it.each(['secret', 'top'])('隐藏 df-%s 后推荐、详情、轮播及下单同步停用，重新显示后恢复', (code) => {
    const category = env.admin('GET', '/admin/categories').find((c) => c.id === `df-${code}`)
    const id = `${code}-01`
    // 先定价，排除因价格为空而拒绝下单的情况。
    const item = env.admin('GET', '/admin/goods/detail', { id })
    env.admin('POST', '/admin/goods/save', { ...item, options: [], price: 2800 })
    const goods = detail(id)
    const placeOrder = () => env.create(id, goods.min, { form: demoFormValues(goods.form) })
    const setVisible = (visible) => env.admin('POST', '/admin/categories/save', { id: category.id, name: category.name, visible })
    const image = { ph: { hue: 140, title: category.name }, w: 750, h: 320 }
    const addBanner = (type, id) => env.admin('POST', '/admin/banners/save', { title: category.name, image, link: { type, id } }).id
    const links = [addBanner('category', category.id), addBanner('goods', id)]
    const banners = () => env.shop('GET', '/banners').map((b) => b.id)
    expect(banners()).toEqual(expect.arrayContaining(links))
    setVisible(false)
    expect(env.shop('GET', '/categories').map((c) => c.id)).not.toContain(category.id)
    expect(feed({ categoryId: category.id }).total).toBe(0)
    for (const result of [feed(), feed({ sectionId: 'operations' })]) {
      expect(result.list.map((g) => g.categoryId)).not.toContain(category.id)
    }
    expect(detail(id).onSale).toBe(false)
    expectErr(placeOrder, ERR.STATE)
    expect(detail('g1010').onSale).toBe(true)
    const visible = banners()
    for (const id of links) expect(visible).not.toContain(id)
    setVisible(true)
    expect(detail(id).onSale).toBe(true)
    const order = placeOrder()
    expect(order).toMatchObject({ status: 'dispatching', offlineService: true, paidAt: null })
    expectErr(() => env.pay(order.id), ERR.STATE)
    expect(banners()).toEqual(expect.arrayContaining(links))
  })
})
