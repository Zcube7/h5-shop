// 经营数据：累计消费、VIP 定级、用户指标、概览汇总。都是纯函数，单独有测试。
import { ORDER_STATUS as S } from '../constants/order.js'
import { VIP_NAMES } from '../constants/vip.js'
import { publicImage } from './placeholder.js'
import { DAY, dateKey, dayStart, monthStart } from './util.js'

/** 算作消费的订单：待发货、已完成、退款中（退款完成后就不算了） */
export const isSpendOrder = (o) => o.status === S.DELIVERING || o.status === S.COMPLETED || o.status === S.REFUNDING

/** 累计消费对应的 VIP 等级：0 = 普通，1~3 = VIP1~3 */
export function vipLevelOf(spent, thresholds) {
  let level = 0
  thresholds.forEach((min, i) => {
    if (spent >= min) level = i + 1
  })
  return level
}

/** VIP 等级 + 离下一级还差多少（分） */
export function vipProgress(spent, thresholds) {
  const level = vipLevelOf(spent, thresholds)
  const next = level < thresholds.length ? level + 1 : null
  return {
    level,
    name: VIP_NAMES[level],
    spent,
    nextLevel: next,
    nextName: next ? VIP_NAMES[next] : '',
    need: next ? thresholds[next - 1] - spent : 0,
    thresholds: thresholds.slice(),
  }
}

const emptySummary = () => ({ spent: 0, spendCount: 0, refundCount: 0, refundAmount: 0, firstAt: null, lastAt: null })
export const EMPTY_SUMMARY = Object.freeze(emptySummary())

/**
 * 按用户汇总订单 → Map(userId → { spent, spendCount, refundCount, refundAmount, firstAt, lastAt })
 * spent = 累计消费；spendCount = 有效订单数；firstAt / lastAt = 首次 / 最近一笔有效订单的下单时间
 */
export function summarizeByUser(orders) {
  const map = new Map()
  for (const o of orders) {
    let s = map.get(o.userId)
    if (!s) map.set(o.userId, (s = emptySummary()))
    if (isSpendOrder(o)) {
      s.spent += o.amount
      s.spendCount += 1
      if (s.firstAt === null || o.createdAt < s.firstAt) s.firstAt = o.createdAt
      if (s.lastAt === null || o.createdAt > s.lastAt) s.lastAt = o.createdAt
    } else if (o.status === S.REFUNDED) {
      s.refundCount += 1
      s.refundAmount += o.amount
    }
  }
  return map
}

/** 活跃情况：active30 = 近 30 天下过单；silent30 = 买过但超过 30 天没下单；never = 从未购买 */
export function activityOf(summary, now) {
  if (!summary.spendCount) return 'never'
  return summary.lastAt >= now - 30 * DAY ? 'active30' : 'silent30'
}

/**
 * 用户页顶部指标 + VIP 分层表
 * payRate = 付费用户 / 总用户；arppu = 总消费 / 付费用户；repeatRate = 买过 2 单以上的付费用户 / 付费用户
 */
export function usersOverview(users, orders, thresholds, now) {
  const sums = summarizeByUser(orders)
  const since30 = now - 30 * DAY
  const levels = VIP_NAMES.map((name, level) => ({ level, name, users: 0, spent: 0, share: 0, avg: 0, spent30: 0, buyers30: 0 }))
  const levelOf = new Map()
  let totalSpent = 0
  let paying = 0
  let repeat = 0
  let new30 = 0
  for (const u of users) {
    const s = sums.get(u.id) || EMPTY_SUMMARY
    const lv = vipLevelOf(s.spent, thresholds)
    levelOf.set(u.id, lv)
    levels[lv].users += 1
    levels[lv].spent += s.spent
    totalSpent += s.spent
    if (s.spendCount > 0) paying += 1
    if (s.spendCount >= 2) repeat += 1
    if (u.joinedAt >= since30) new30 += 1
  }
  const buyers30 = levels.map(() => new Set())
  for (const o of orders) {
    if (!isSpendOrder(o) || o.paidAt < since30) continue
    const lv = levelOf.get(o.userId)
    if (lv === undefined) continue
    levels[lv].spent30 += o.amount
    buyers30[lv].add(o.userId)
  }
  for (const l of levels) {
    l.buyers30 = buyers30[l.level].size
    l.share = totalSpent ? l.spent / totalSpent : 0
    l.avg = l.users ? Math.round(l.spent / l.users) : 0
  }
  return {
    totalUsers: users.length,
    newUsers30: new30,
    payingUsers: paying,
    payRate: users.length ? paying / users.length : 0,
    arppu: paying ? Math.round(totalSpent / paying) : 0,
    repeatRate: paying ? repeat / paying : 0,
    totalSpent,
    levels,
    thresholds: thresholds.slice(),
  }
}

/** 单个用户的消费详情：近 6 个月每月消费、常买分类 Top 3 */
export function userSpendDetail(userOrders, categories, now) {
  const months = []
  for (let i = 5; i >= 0; i--) {
    const from = monthStart(now, -i)
    const d = new Date(from)
    months.push({ month: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`, label: `${d.getMonth() + 1}月`, from, to: monthStart(now, -i + 1), amount: 0, orders: 0 })
  }
  const byCat = new Map()
  for (const o of userOrders) {
    if (!isSpendOrder(o)) continue
    const m = months.find((x) => o.paidAt >= x.from && o.paidAt < x.to)
    if (m) {
      m.amount += o.amount
      m.orders += 1
    }
    const key = o.goods.categoryId || ''
    const c = byCat.get(key) || { categoryId: key, amount: 0, count: 0 }
    c.amount += o.amount
    c.count += 1
    byCat.set(key, c)
  }
  const catName = new Map(categories.map((c) => [c.id, c.name]))
  const topCategories = [...byCat.values()]
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 3)
    .map((c) => ({ ...c, name: catName.get(c.categoryId) || '已删除的分类' }))
  return { monthly: months.map(({ month, label, amount, orders }) => ({ month, label, amount, orders })), topCategories }
}

/** 某段时间（[from, to)）的成交：成交额、支付订单数按付款时间算，退款额按退款完成时间算 */
function periodSummary(orders, users, from, to) {
  let gmv = 0
  let paidOrders = 0
  let refundAmount = 0
  for (const o of orders) {
    if (o.paidAt != null && o.paidAt >= from && o.paidAt < to) {
      gmv += o.amount
      paidOrders += 1
    }
    if (o.refundedAt != null && o.refundedAt >= from && o.refundedAt < to) refundAmount += o.amount
  }
  const newUsers = users.filter((u) => u.joinedAt >= from && u.joinedAt < to).length
  return { gmv, paidOrders, refundAmount, newUsers }
}

/** 卡密商品的可售数：Map(goodsId → { unused, locked, sold, void }) */
export function cardStatsByGoods(cards) {
  const map = new Map()
  for (const c of cards) {
    let s = map.get(c.goodsId)
    if (!s) map.set(c.goodsId, (s = { unused: 0, locked: 0, sold: 0, void: 0 }))
    s[c.status] += 1
  }
  return map
}

/** 库存告急：在售的卡密商品，可售数 ≤ 阈值（含卖完的） */
export function lowStockGoods(goods, cards, threshold) {
  const stats = cardStatsByGoods(cards)
  return goods
    .filter((g) => !g.deleted && g.status === 'on' && g.deliver.mode === 'card')
    .map((g) => ({ id: g.id, title: g.title, stock: stats.get(g.id)?.unused || 0 }))
    .filter((g) => g.stock <= threshold)
    .sort((a, b) => a.stock - b.stock || a.id.localeCompare(b.id))
}

/** 后台概览 */
export function dashboardSummary({ orders, users, goods, cards, settings, now, days }) {
  const today0 = dayStart(now)
  const tomorrow0 = dayStart(now, 1)
  const yesterday0 = dayStart(now, -1)

  const trend = []
  for (let i = days - 1; i >= 0; i--) {
    const from = dayStart(now, -i)
    const to = dayStart(now, -i + 1)
    const p = periodSummary(orders, [], from, to)
    trend.push({ date: dateKey(from), gmv: p.gmv, orders: p.paidOrders, refund: p.refundAmount })
  }

  // 热销：这段时间内付款、现在仍算消费的订单，按件数排
  const rangeFrom = dayStart(now, -(days - 1))
  const byGoods = new Map()
  for (const o of orders) {
    if (!isSpendOrder(o) || o.paidAt < rangeFrom) continue
    const r = byGoods.get(o.goods.id) || { id: o.goods.id, title: o.goods.title, image: o.goods.image, qty: 0, amount: 0 }
    r.qty += o.quantity
    r.amount += o.amount
    byGoods.set(o.goods.id, r)
  }
  const topGoods = [...byGoods.values()]
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount)
    .slice(0, 10)
    .map((r) => ({ ...r, image: publicImage(r.image).url }))

  const low = lowStockGoods(goods, cards, settings.lowStock)
  return {
    today: periodSummary(orders, users, today0, tomorrow0),
    // 今天还没过完：和昨天的同一时段比（0 点到现在这个钟点），不和昨天全天比
    yesterday: periodSummary(orders, users, yesterday0, Math.min(today0, yesterday0 + (now - today0))),
    todo: {
      delivering: orders.filter((o) => o.status === S.DELIVERING).length,
      refunding: orders.filter((o) => o.status === S.REFUNDING).length,
      lowStock: low.length,
    },
    lowStock: low.slice(0, 10),
    trend,
    topGoods,
    days,
  }
}
