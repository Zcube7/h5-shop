// 详情报价和提交订单共用同一套规则。客户端只选择档位和意向打手。
import { ORDER_STATUS as S } from '../constants/order.js'
import { boosterRankOrder } from '../constants/staff.js'
import { FAMILY_SIZES, VIP_NAMES } from '../constants/vip.js'
import { businessAt, isBoosterActive, isSpendOrder, vipProgress } from './stats.js'
import { boosterProfile } from './boosterProfiles.js'
import { assignedBoosterIds } from './dispatch.js'
import { dateKey, dayStart, monthStart } from './util.js'

const weekStart = (t) => dayStart(t, -((new Date(t).getDay() + 6) % 7))
const counts = (o) => o.status !== S.CANCELLED && o.status !== S.REFUNDED

/** floor = 买家的保底等级（user.vipFloor） */
export function buyerVip(orders, userId, settings, now, floor = 0) {
  const last = monthStart(now, -1)
  const current = monthStart(now)
  const week = weekStart(now)
  let spent = 0, thisMonth = 0, lastMonth = 0, weeklyUsed = false
  for (const o of orders) {
    if (o.userId !== userId || !counts(o)) continue
    if (o.goods.weeklyBenefit && o.createdAt >= week) weeklyUsed = true
    if (!isSpendOrder(o)) continue
    spent += o.amount
    if (businessAt(o) >= current) thisMonth += o.amount
    else if (businessAt(o) >= last) lastMonth += o.amount
  }
  const vip = vipProgress(spent, settings.vipThresholds, floor)
  const perk = ['', '绝密趣味单每周一次 9.7 折', '绝密趣味单每周一次 9.7 折',
    '绝密趣味单每周一次 9.5 折', '绝密趣味单每周一次 9.5 折',
    '机密趣味单每周一次 9.7 折', '机密趣味单每周一次 9.7 折'][vip.level]
  return { ...vip, active: Math.max(lastMonth, thisMonth) >= 50000, weeklyUsed, perk }
}

const family = (user, level) => new Set((user.familyIds || []).slice(0, FAMILY_SIZES[level]))

// 正式店铺里只有开通登录的打手可以接单。演示模式仍允许展示未开通的资料。
export function bookingStaff(ctx) {
  const staff = ctx.load('staff')
  return ctx.real ? staff.filter((s) => s.passwordHash) : staff
}

// 选人、商品详情和提交订单使用同一份接单状态。意向不占用派单名额。
export function boosterRoster(staff, orders, categoryIds, user, level, profiles) {
  const active = new Map()
  const members = family(user, level)
  for (const order of orders) {
    if (!isBoosterActive(order)) continue
    for (const id of assignedBoosterIds(order)) active.set(id, (active.get(id) || 0) + 1)
  }
  const roster = []
  for (const s of staff) {
    if (s.role !== 'booster' || s.status !== 'active') continue
    const games = s.games.filter((id) => categoryIds.has(id))
    if (!games.length) continue
    const full = (active.get(s.id) || 0) >= s.maxActive
    const status = !s.online ? 'offline' : full ? 'busy' : 'available'
    const { avatar, ...profile } = boosterProfile(s, profiles)
    roster.push({ id: s.id, name: s.name, categoryIds: games, status, family: members.has(s.id),
      ...profile, ...(avatar && { avatar }) })
  }
  return roster.sort((a, b) => Number(b.family) - Number(a.family) || boosterRankOrder(a.rank) - boosterRankOrder(b.rank))
}

export function availableBoosters(staff, orders, categoryId, user, level, profiles) {
  return boosterRoster(staff, orders, new Set([categoryId]), user, level, profiles)
    .filter((s) => s.status === 'available')
    .map(({ id, name, family, rank, avatar, kookAvatar }) => ({
      id, name, family, rank, ...(avatar && { avatar }), ...(kookAvatar && { kookAvatar }),
    }))
}

function discounts(g, item, vip, birthday) {
  const level = vip.level
  const top = g.categoryId === 'df-top'
  const secret = g.categoryId === 'df-secret'
  const type = item.vipType || g.vipType
  if (!level || !g.vipDiscount || (!top && !secret)) return {}
  if (type === 'fun' && !vip.weeklyUsed && (level >= 5 ? secret : top)) {
    return { benefit: '每周趣味单', rate: level === 3 || level === 4 ? 95 : 97, weeklyBenefit: true }
  }
  if (type !== 'standard') return {}
  if (top && birthday && level <= 2) return { benefit: '生日福利', rate: level === 1 ? 95 : 93 }
  if (top && level >= 5) return { benefit: '绝密全价单', rate: level === 5 ? 97 : 95 }
  if ((top && (level === 2 || level === 3)) || (secret && level === 4)) {
    return { familyRate: level === 3 ? 95 : 97 }
  }
  return {}
}

// 118 首单体验与 268 每周体验按原档位编号识别，后台调整售价或顺序不影响已用次数。
function experienceLimits(g, item, level) {
  let limit = item.limit || 0
  let weeklyLimit = item.weeklyLimit || 0
  if (g.vipDiscount && g.id === 'top-01') {
    if (item.id === 'p01' && limit) limit += [0, 1, 2, 4, 0, 0, 0][level]
    if (item.id === 'p03' && weeklyLimit && level >= 4) weeklyLimit = level === 4 ? weeklyLimit + 1 : 0
  }
  return { limit, weeklyLimit }
}

export function quoteService(g, orders, user, settings, now) {
  const vip = buyerVip(orders, user.id, settings, now, user.vipFloor)
  const min = g.deliver.min || 1
  const today = dayStart(now)
  const week = weekStart(now)
  const used = new Map()
  let total = 0
  for (const o of orders) {
    if (o.userId !== user.id || o.goods.id !== g.id || !counts(o)) continue
    total += o.quantity
    const id = o.goods.optionId
    if (!id) continue
    const count = used.get(id) || { all: 0, today: 0, week: 0 }
    count.all += o.quantity
    if (o.createdAt >= today) count.today += o.quantity
    if (o.createdAt >= week) count.week += o.quantity
    used.set(id, count)
  }
  const source = g.options?.length ? g.options : g.price > 0
    ? [{ id: '', group: '', label: g.subtitle || g.title, price: g.price }]
    : []
  const options = source.map((item) => {
    const { id, group, label, price, dailyLimit = 0 } = item
    const { limit, weeklyLimit } = experienceLimits(g, item, vip.level)
    const required = Math.max(g.minVip || 0, item.minVip || 0)
    const count = used.get(id)
    const perUser = g.userLimit ? g.userLimit - total : Infinity
    const perOption = limit ? limit - (count?.all || 0) : Infinity
    const perDay = dailyLimit ? dailyLimit - (count?.today || 0) : Infinity
    const perWeek = weeklyLimit ? weeklyLimit - (count?.week || 0) : Infinity
    let blocked = ''
    if (vip.level < required) blocked = `${VIP_NAMES[required]} 及以上可购`
    else if (perUser < min) blocked = '已达商品限购上限'
    else if (perOption < min) blocked = '该价位已达限购上限'
    else if (perDay < min) blocked = '今日已达限购上限'
    else if (perWeek < min) blocked = '本周已达限购上限'
    const max = blocked ? 0 : Math.min(g.limit, perUser, perOption, perDay, perWeek)
    return {
      id, group, label, price, limit, dailyLimit, weeklyLimit, minVip: required, max, blocked,
      rate: 100, ...discounts(g, item, vip, user.birthday === dateKey(now).slice(5)),
    }
  })
  return { vip, options, userLimit: g.userLimit || 0, minVip: g.minVip || 0 }
}
