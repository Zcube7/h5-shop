import { beforeAll, describe, expect, it } from 'vitest'
import { setup } from './helpers.js'

function allPages(load) {
  const { list, total, size } = load(1)
  for (let page = 2; page <= Math.ceil(total / size); page++) list.push(...load(page).list)
  expect(list).toHaveLength(total)
  return list
}

describe('新库演示订单与当前商城目录', () => {
  let env, orders, cards, catalog
  beforeAll(() => {
    env = setup({ catalog: 'new' })
    const feed = allPages((page) => env.shop('GET', '/goods/feed', { page, size: 50 }))
    cards = new Map(feed.map((g) => [g.id, g]))
    catalog = new Map(env.read('goods').map((g) => [g.id, g]))
    orders = allPages((page) => env.admin('GET', '/admin/orders/list', { page, size: 100 }))
  })

  it('后台全部订单来自六个在售专区，快照、缩略图、价位、数量和实付金额一致', () => {
    const categories = env.shop('GET', '/categories')
    expect(categories).toHaveLength(6)
    expect(new Set(orders.map((o) => o.goods.id))).toEqual(new Set(cards.keys()))
    expect(new Set(orders.map((o) => o.goods.categoryId))).toEqual(new Set(categories.map((c) => c.id)))
    expect(orders.map((o) => o.id).sort()).toEqual(env.read('orders').map((o) => o.id).sort())
    expect(orders.some((o) => o.status === 'completed')).toBe(true)
    for (const { id, goods: snap, quantity, amount } of orders) {
      const card = cards.get(snap.id)
      const g = catalog.get(snap.id)
      expect(card, id).toMatchObject({ deliverMode: 'service', categoryId: snap.categoryId, title: snap.title, unit: snap.unit })
      expect(snap.deliverMode, id).toBe('service')
      expect(snap.retired, id).not.toBe(true)
      expect(snap.image.url, id).toBe(card.image.url)
      expect(snap.image.url, id).toMatch(g.poster ? /-thumb\.webp$/ : /\S/)
      expect(Number.isInteger(quantity) && quantity >= (g.deliver.min || 1) && quantity <= g.limit, id).toBe(true)
      if (g.options?.length) {
        const option = g.options.find((o) => o.id === snap.optionId)
        expect(option, id).toBeDefined()
        expect(snap, id).toMatchObject({ optionGroup: option.group, optionLabel: option.label, basePrice: option.price })
        expect(snap.price, id).toBe(Math.round(option.price * (snap.rate ?? 100) / 100))
      } else expect(snap.price, id).toBe(g.price)
      expect(snap.price, id).toBeGreaterThan(0)
      expect(amount, id).toBe(snap.price * quantity)
    }
  })

  it('新生成的演示订单由管理员确认或驳回报单', () => {
    const admin = env.staffOf('admin')
    const reviews = orders.flatMap((o) => o.events).filter((e) => e.kind === 'confirm' || e.kind === 'reject')
    expect(new Set(reviews.map((e) => e.kind))).toEqual(new Set(['confirm', 'reject']))
    expect(reviews.every((e) => e.byId === admin.id && e.by === '管理员 ' + admin.name)).toBe(true)
  })

  it('概览热销榜使用当前商品名称和封面', () => {
    const { topGoods } = env.admin('GET', '/admin/dashboard', { days: 30 })
    expect(topGoods.length).toBeGreaterThan(0)
    for (const item of topGoods) {
      const card = cards.get(item.id)
      expect(item).toMatchObject({ title: card.title, image: card.image.url })
    }
  })

  it('派单台四列与后台订单列表、详情一致，双人单能展示两名不同的打手', () => {
    const cs = env.as('kefu1')
    const { columns } = cs('GET', '/admin/workbench/cs')
    expect(columns.dispatching.map((o) => o.preferredBoosters?.length || 0).sort()).toEqual([0, 1, 2])
    for (const status of ['dispatching', 'assigned', 'serving', 'confirming']) {
      const rows = columns[status]
      expect(rows.length).toBeGreaterThan(0)
      const listed = orders.filter((o) => o.status === status)
      expect(rows.map((o) => o.id).sort()).toEqual(listed.map((o) => o.id).sort())
      for (const { id, goods, amount, quantity } of rows) {
        expect(listed.find((o) => o.id === id)).toMatchObject({ goods, amount, quantity })
        expect(cs('GET', '/admin/orders/detail', { id })).toMatchObject({ status, goods, amount, quantity })
      }
    }
    const team = orders.find((o) => o.boosters.length === 2)
    expect(team).toBeDefined()
    expect(new Set(team.boosters.map((b) => b.id)).size).toBe(2)
    expect(team.boosters.every((b) => b.name)).toBe(true)
    expect(env.admin('GET', '/admin/orders/detail', { id: team.id }).boosters).toEqual(team.boosters)
  })

  it('模拟会员的订单关联小家庭，商城当前用户保留自选权和体验名额', () => {
    const me = env.shop('GET', '/user/profile')
    expect(env.shop('GET', '/user/vip-family')).toMatchObject({ lockedAt: null, members: [] })
    const sample = orders.find((o) => o.userId !== me.id && o.buyer.vipLevel > 0 && o.buyer.vipFamily?.members.length)
    expect(sample).toBeDefined()
    const { list } = env.as('kefu1')('GET', '/admin/families', { keyword: sample.userId })
    const family = list.find((u) => u.id === sample.userId)
    expect(family).toBeDefined()
    expect(family.members.map((m) => m.id)).toEqual(sample.buyer.vipFamily.members.map((m) => m.id))
    const mine = orders.filter((o) => o.userId === me.id && !['cancelled', 'refunded'].includes(o.status))
    expect(mine.some((o) => o.goods.optionGroup?.includes('体验'))).toBe(false)
    for (const g of catalog.values()) {
      if (!cards.has(g.id) || !g.options?.some((o) => o.group.includes('体验'))) continue
      const { options } = env.shop('GET', '/goods/detail', { id: g.id })
      for (const option of options.filter((o) => o.group.includes('体验') && o.minVip <= me.vip.level)) {
        const caps = [g.limit, option.limit, option.dailyLimit, option.weeklyLimit].filter((n) => n > 0)
        expect(option.max).toBe(Math.min(...caps))
      }
    }
  })
})
