// 经营数据：累计消费、VIP 定级、用户指标、概览汇总。都是纯函数，单独有测试。
import { BOOSTER_ACTIVE_STATUSES, ORDER_STATUS as S, PAID_STATUSES } from '../constants/order.js'
import { VIP_NAMES } from '../constants/vip.js'
import { assignedBoosterIds } from './dispatch.js'
import { staffAvatars } from './boosterProfiles.js'
import { publicImage } from './placeholder.js'
import { DAY, dateKey, dayStart, monthStart } from './util.js'

/** 平台外结算的服务单首次开始时计入业绩，不虚构付款记录。 */
export const businessAt = (o) => o.offlineService ? o.firstStartedAt : o.paidAt
export const isSpendOrder = (o) => PAID_STATUSES.includes(o.status) && (!o.offlineService || o.firstStartedAt != null)

// ---------- 陪玩服务：分成和收入 ----------
/** 整单打手分成（分）= 实付 × 分成比例，四舍五入到分 */
export const splitAmount = (o) => Math.round((o.amount * (o.ratio || 0)) / 100)

/** 先算总额再平分。总额为奇数分时，首位打手多一分。 */
export function boosterSplit(o, id) {
  const ids = assignedBoosterIds(o)
  const index = ids.indexOf(id)
  if (index < 0) return 0
  const total = splitAmount(o)
  return Math.floor(total / ids.length) + (index < total % ids.length ? 1 : 0)
}

/** 计入打手收入的单：管理员确认完成的服务单（完成后申请售后、还在审核的照算；同意退款后不算） */
export function isIncomeOrder(o) {
  if (o.goods?.deliverMode !== 'service' || !assignedBoosterIds(o).length) return false
  return o.status === S.COMPLETED || (o.status === S.REFUNDING && o.refundFrom === S.COMPLETED)
}

export const orderIncome = (o) => (isIncomeOrder(o) ? splitAmount(o) : 0)

/** 打手手上的单：待接单、进行中、待确认（这几个状态里申请了退款、暂停服务的也算） */
export const isBoosterActive = (o) =>
  BOOSTER_ACTIVE_STATUSES.includes(o.status) || (o.status === S.REFUNDING && BOOSTER_ACTIVE_STATUSES.includes(o.refundFrom))

/**
 * 员工业绩 Map(staffId → {...})，[from, to) 时间段内：
 * 打手：done 完成单数、income 收入、declines 拒单、giveups 退单、avgMinutes 平均用时（开始服务到管理员确认）；
 * dispatches 记录派单（含改派），confirms 记录管理员确认完成的次数。
 * active = 打手现在手上的单数（不看时间段）。拒单、派单这些按处理记录里的 byId 统计。
 */
export function staffPerformance(orders, from = 0, to = Infinity) {
  const map = new Map()
  const get = (id) => {
    let p = map.get(id)
    if (!p) map.set(id, (p = { active: 0, done: 0, income: 0, declines: 0, giveups: 0, dispatches: 0, confirms: 0, avgMinutes: 0, minutes: 0, timed: 0 }))
    return p
  }
  for (const o of orders) {
    for (const id of assignedBoosterIds(o)) {
      const p = get(id)
      if (isBoosterActive(o)) p.active += 1
      if (isIncomeOrder(o) && o.deliveredAt >= from && o.deliveredAt < to) {
        p.done += 1
        p.income += boosterSplit(o, id)
        const startedAt = o.startedAt ?? o.acceptedAt
        if (startedAt) {
          p.minutes += (o.deliveredAt - startedAt) / 60000
          p.timed += 1
        }
      }
    }
    for (const e of o.events || []) {
      if (!e.byId || !e.kind || e.at < from || e.at >= to) continue
      const p = get(e.byId)
      if (e.kind === 'decline') p.declines += 1
      else if (e.kind === 'giveup') p.giveups += 1
      else if (e.kind === 'dispatch' || e.kind === 'redispatch') p.dispatches += 1
      else if (e.kind === 'confirm') p.confirms += 1
    }
  }
  for (const p of map.values()) {
    p.avgMinutes = p.timed ? Math.round(p.minutes / p.timed) : 0
    delete p.minutes
    delete p.timed
  }
  return map
}

export const EMPTY_PERF = Object.freeze({ active: 0, done: 0, income: 0, declines: 0, giveups: 0, dispatches: 0, confirms: 0, avgMinutes: 0 })

/** 概览「团队」一栏 */
export function teamSummary(orders, staff, now, kookProfiles) {
  const today0 = dayStart(now)
  const month0 = monthStart(now)
  const boosters = staff.filter((s) => s.role === 'booster' && s.status === 'active')
  const month = staffPerformance(orders, month0)
  const today = staffPerformance(orders, today0)
  let gmv = 0
  let share = 0
  let done = 0
  let doneToday = 0
  for (const o of orders) {
    if (!isIncomeOrder(o)) continue
    if (o.deliveredAt >= month0) {
      gmv += o.amount
      share += splitAmount(o)
      done += 1
    }
    if (o.deliveredAt >= today0) doneToday += 1
  }
  return {
    boostersOnline: boosters.filter((b) => b.online).length,
    boostersTotal: boosters.length,
    serving: orders.filter((o) => o.status === S.SERVING).length,
    doneToday,
    month: { gmv, share, keep: gmv - share, done },
    rank: boosters
      .map((b) => ({
        id: b.id, name: b.name, online: b.online, ...staffAvatars(b, kookProfiles),
        done: month.get(b.id)?.done || 0, income: month.get(b.id)?.income || 0,
      }))
      .sort((a, b) => b.income - a.income || b.done - a.done || a.id.localeCompare(b.id)),
    cs: staff
      .filter((s) => s.role === 'cs' && s.status === 'active')
      .map((c) => ({ id: c.id, name: c.name, dispatches: today.get(c.id)?.dispatches || 0, confirms: today.get(c.id)?.confirms || 0 })),
  }
}

/**
 * 累计消费对应的 VIP 等级：0 = 普通，1~6 = VIP1~6。
 * floor = 保底等级（顾客名册关联后的 KOOK 等级），取消费等级和保底中较高的。
 */
export function vipLevelOf(spent, thresholds, floor = 0) {
  let level = 0
  thresholds.forEach((min, i) => {
    if (spent >= min) level = i + 1
  })
  return Math.max(level, Math.min(Number(floor) || 0, thresholds.length))
}

/** VIP 等级 + 离下一级还差多少（分）。有保底时等级取较高者，升级所需仍按消费金额计算。 */
export function vipProgress(spent, thresholds, floor = 0) {
  const level = vipLevelOf(spent, thresholds, floor)
  const next = level < thresholds.length ? level + 1 : null
  return {
    level,
    floor: Math.min(Number(floor) || 0, thresholds.length),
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
  const levels = VIP_NAMES.slice(0, thresholds.length + 1).map((name, level) => ({ level, name, users: 0, spent: 0, share: 0, avg: 0, spent30: 0, buyers30: 0 }))
  const levelOf = new Map()
  let totalSpent = 0
  let paying = 0
  let repeat = 0
  let new30 = 0
  for (const u of users) {
    const s = sums.get(u.id) || EMPTY_SUMMARY
    const lv = vipLevelOf(s.spent, thresholds, u.vipFloor)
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
    if (!isSpendOrder(o) || businessAt(o) < since30) continue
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

/**
 * 顾客名册里还没关联商城账号的顾客：按名册等级分层计数。已关联的已经算在商城买家里，不重复计。
 * byLevel[i] = 等级 i（0 = 普通）的未注册人数。
 */
export function rosterOverview(customers, maxLevel) {
  const pending = customers.filter((c) => !c.userId)
  const byLevel = Array.from({ length: maxLevel + 1 }, () => 0)
  for (const c of pending) byLevel[Math.min(Math.max(c.vipFloor || 0, 0), maxLevel)] += 1
  return {
    total: customers.length,
    linked: customers.length - pending.length,
    pending: pending.length,
    pendingVip: pending.filter((c) => c.vipFloor > 0).length,
    byLevel,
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
    const at = businessAt(o)
    const m = months.find((x) => at >= x.from && at < x.to)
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
    const at = businessAt(o)
    if (at != null && at >= from && at < to) {
      gmv += o.amount
      paidOrders += 1
    }
    if (o.refundedAt != null && o.refundedAt >= from && o.refundedAt < to) refundAmount += o.amount
  }
  const newUsers = users.filter(u => !u.managed && (u.registeredAt ?? u.joinedAt) >= from && (u.registeredAt ?? u.joinedAt) < to).length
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
export function dashboardSummary({ orders, users, goods, cards, settings, now, days, staff = [], kookProfiles }) {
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
    if (!isSpendOrder(o) || businessAt(o) < rangeFrom) continue
    const r = byGoods.get(o.goods.id) || { id: o.goods.id, title: o.goods.title, image: o.goods.image, qty: 0, amount: 0 }
    r.qty += o.quantity
    r.amount += o.amount
    byGoods.set(o.goods.id, r)
  }
  const topGoods = [...byGoods.values()]
    .sort((a, b) => b.qty - a.qty || b.amount - a.amount)
    .slice(0, 10)
    .map((r) => ({ ...r, image: publicImage(r.image ?? goods.find((g) => g.id === r.id)?.image).url }))

  const low = lowStockGoods(goods, cards, settings.lowStock)
  return {
    today: periodSummary(orders, users, today0, tomorrow0),
    // 今天还没过完：和昨天的同一时段比（0 点到现在这个钟点），不和昨天全天比
    yesterday: periodSummary(orders, users, yesterday0, Math.min(today0, yesterday0 + (now - today0))),
    todo: {
      dispatching: orders.filter((o) => o.status === S.DISPATCHING).length,
      awaitingStart: orders.filter((o) => o.status === S.AWAITING_START).length,
      confirming: orders.filter((o) => o.status === S.CONFIRMING).length,
      delivering: orders.filter((o) => o.status === S.DELIVERING).length,
      refunding: orders.filter((o) => o.status === S.REFUNDING).length,
      lowStock: low.length,
    },
    team: teamSummary(orders, staff, now, kookProfiles),
    lowStock: low.slice(0, 10),
    trend,
    topGoods,
    days,
  }
}
