// 订单按角色给不同的视图，都是白名单：管理员 / 客服、打手、买家各一份。
// 列表、详情和每个操作的返回结果都要经过这里，别直接把存储里的订单返回出去。
import { ORDER_STATUS as S, SERVICE_STATUSES } from '../constants/order.js'
import { preferredBoostersOf } from '../utils/orderBoosters.js'
import { profilesByBuyer } from './identity.js'
import { partnerOf } from './partners.js'
import { hallStaffView } from './hall.js'
import { canCancel, canEditTeamCode, canRefund, canRelease, REPORT_BUYER_TEXT } from './orders.js'
import { acceptedBoosterIds, assignedBoosterIds } from './dispatch.js'
import { realFormField } from './seed.js'
import { lockedFamily } from './vipFamily.js'
import { publicImage } from './placeholder.js'
import { boosterSplit, EMPTY_SUMMARY, isIncomeOrder, splitAmount, summarizeByUser, vipLevelOf } from './stats.js'

/** 报单截图：编号 → 图片地址 */
export function imageResolver(images) {
  const byId = new Map(images.map((m) => [m.id, m]))
  return (ids) =>
    (ids || [])
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((m) => publicImage(m.image).url)
}

const isService = (o) => o.goods?.deliverMode === 'service'

// 账号类字段只在打手服务中返回原文。下单回执、买家和客服界面都只需知道有没有填写。
function orderForm(order, c) {
  const fields = order.form || []
  return c.real ? fields.filter(realFormField) : fields
}

function maskedForm(order, c) {
  return orderForm(order, c).map(({ label, value, visible, cleared }) => ({
    label,
    visible,
    value: cleared ? '' : visible === 'serving' && value ? '••••••' : value,
    ...(cleared && { cleared: true }),
  }))
}

/** 管理员 / 客服在这单上能做的操作（页面按它显示按钮，接口里还会再校验一遍） */
export function staffActions(o, me) {
  const admin = me.role === 'admin'
  const a = []
  if (o.status === S.DISPATCHING) {
    a.push('dispatch')
    if (canRelease(o)) a.push('release')
  } else if (o.status === S.ASSIGNED) a.push('redispatch', 'withdraw')
  else if (o.status === S.AWAITING_START) a.push('start', 'withdraw')
  else if (o.status === S.SERVING) a.push('withdraw')
  else if (o.status === S.CONFIRMING && admin) a.push('confirm', 'reject')
  else if (o.status === S.DELIVERING) a.push(o.goods.deliverMode === 'card' ? 'deliverStock' : 'deliver')
  else if (o.status === S.REFUNDING) a.push('review')
  if (o.status === S.DELIVERING && o.goods.deliverMode === 'card') a.push('deliver')
  if (canCancel(o)) a.push('cancel')
  // 服务开始过的陪玩单，客服可以替顾客登记售后（结果仍走审核）。
  if (o.offlineService && o.firstStartedAt != null && (o.status === S.COMPLETED || SERVICE_STATUSES.includes(o.status))) a.push('aftersale')
  if (admin && !o.offlineService && (o.status === S.DELIVERING || o.status === S.COMPLETED || SERVICE_STATUSES.includes(o.status))) a.push('refund')
  if (admin && isService(o) && (SERVICE_STATUSES.includes(o.status) || o.status === S.COMPLETED || o.status === S.REFUNDING)) a.push('split')
  a.push('remark')
  return a
}

/** 打手在这单上能做的操作；退款审核中暂停服务，什么都不能做 */
export function boosterActions(o, boosterId) {
  if (o.status === S.ASSIGNED) return acceptedBoosterIds(o).includes(boosterId) ? ['giveUp'] : ['accept', 'decline']
  if (o.status === S.AWAITING_START) return ['giveUp']
  if (o.status === S.SERVING) return ['report', 'giveUp']
  return []
}

const who = (st) => (st ? { id: st.id, name: st.name } : null)

// 买家本人及客服、管理员的详情专用，列表与派单台只带版本号。
function bookingDetails(o) {
  return {
    contactType: o.contactType, contact: o.contact, gameId: o.gameId, teamCode: o.teamCode,
    canEditTeamCode: canEditTeamCode(o),
  }
}

// 买家与客服读取下单时的意向快照，不随实际派单或员工更名而变化。
function preferredView(order) {
  const preferredBoosters = preferredBoostersOf(order)
  return { preferredBoosters, preferredBooster: preferredBoosters[0] || null }
}

/**
 * 管理员 / 客服看的订单：完整信息 + 买家、负责客服、打手、分成、能做的操作。
 * c = { buyer(userId), settings, now, me, staffById, images(ids) }；detail = true 时报单带截图
 */
export function staffOrderView(o, c, detail = false) {
  const boosterIds = assignedBoosterIds(o)
  const accepted = acceptedBoosterIds(o)
  const { contactType, contact, gameId, teamCode, ...common } = o
  const v = {
    ...common,
    ...(c.real && detail && bookingDetails(o)),
    ...hallStaffView(o, c.staffById),
    ...preferredView(o),
    form: maskedForm(o, c),
    goods: { ...o.goods, image: c.orderImage(o) },
    buyer: c.buyer(o.userId),
    canRefund: canRefund(o, c.settings, c.now),
    cs: who(c.staffById.get(o.csId)),
    booster: who(c.staffById.get(boosterIds[0])),
    boosterIds,
    boosters: boosterIds.map((id) => ({
      id, name: c.staffById.get(id)?.name || '原打手', accepted: accepted.includes(id), split: boosterSplit(o, id),
    })),
    split: isService(o) ? splitAmount(o) : 0, // 打手这单的分成（完成后才计入收入）
    incomeCounted: isIncomeOrder(o),
    actions: staffActions(o, c.me),
    reports: (o.reports || []).map((r) => ({ ...r, images: detail ? c.images(r.imageIds) : [] })),
  }
  // 核实事件包含操作人编号。旧订单也按该编号查昵称，账号不存在时使用事件中的姓名。
  if (o.offlineService && o.status === S.DISPATCHING) {
    const release = o.events?.find((event) => event.kind === 'release')
    v.releasedBy = c.staffById.get(release?.byId)?.name || release?.by?.replace(/^(?:管理员|客服)\s+/, '') || ''
  }
  delete v.hallEntries
  delete v.reportOffset
  return v
}

/** 打手这单在哪个页签：退款审核中的按申请前的状态算 */
export const boosterStage = (o) => (o.status === S.REFUNDING ? o.refundFrom : o.status)

// 退单后客服保留完整报单记录，新打手只看本轮的截图、说明和驳回原因。
function assignmentReports(o) {
  const reports = o.reports || []
  if (!reports.length) return []
  if (Number.isInteger(o.reportOffset)) return reports.slice(o.reportOffset)

  // 旧订单没有起点。时间缺失或精确到同一毫秒时，按处理记录的先后确认本轮报单数。
  if (o.dispatchedAt == null || reports.some((r) => r.at == null || r.at === o.dispatchedAt)) {
    const events = o.events || []
    const start = events.findLastIndex((e) => e.kind === 'dispatch' || e.kind === 'redispatch')
    if (start >= 0) {
      const count = events.slice(start).filter((e) => e.kind === 'report').length
      return count ? reports.slice(-count) : []
    }
  }
  return o.dispatchedAt == null ? [] : reports.filter((r) => r.at != null && r.at >= o.dispatchedAt)
}

/**
 * 打手看的订单：看不到买家是谁、买家留言、处理记录、仅客服的字段；
 * 正式店铺只在订单进行中向当班打手展示游戏 ID 和组队码。
 */
export function boosterOrderView(o, c, detail = false) {
  const serving = o.status === S.SERVING
  const team = assignedBoosterIds(o)
  const accepted = acceptedBoosterIds(o)
  const otherId = team.find((id) => id !== c.me.id)
  const cs = c.staffById.get(o.csId)
  const reports = assignmentReports(o)
  const form = orderForm(o, c)
  const last = reports[reports.length - 1]
  return {
    id: o.id,
    ...(c.real && { version: o.version }),
    ...(c.real && serving && team.includes(c.me.id) && { gameId: o.gameId, teamCode: o.teamCode }),
    status: o.status,
    stage: boosterStage(o),
    paused: o.status === S.REFUNDING,
    goods: { id: o.goods.id, title: o.goods.title, image: c.orderImage(o), categoryId: o.goods.categoryId, unit: o.goods.unit || '',
      optionGroup: o.goods.optionGroup, optionLabel: o.goods.optionLabel },
    quantity: o.quantity,
    form: form
      .filter((f) => f.visible === 'booster' || (f.visible === 'serving' && serving))
      .map((f) => ({ label: f.label, value: f.value, visible: f.visible })),
    hasSecret: form.some((f) => f.visible === 'serving'),
    dispatchNote: o.dispatchNote,
    orderTypeName: o.orderTypeName,
    ratio: o.ratio,
    teamSize: team.length,
    acceptedCount: accepted.length,
    acceptedByMe: accepted.includes(c.me.id),
    teammate: otherId && c.partner?.id === otherId ? c.partner.name : '',
    split: boosterSplit(o, c.me.id),
    incomeCounted: isIncomeOrder(o),
    offlineService: o.offlineService,
    paidAt: o.paidAt,
    dispatchedAt: o.dispatchedAt,
    acceptedAt: o.acceptedAt,
    startedAt: o.startedAt,
    completedAt: o.deliveredAt,
    refundedAt: o.refundedAt,
    stateAt: o.stateAt,
    cs: cs ? { name: cs.name, contact: cs.contact } : null,
    // 进行中且上一次报单被驳回：卡片上直接显示驳回原因
    lastReject: serving && last?.rejectedAt ? { at: last.rejectedAt, reason: last.rejectReason } : null,
    reports: detail
      ? reports.map((r) => ({ at: r.at, text: r.text, images: c.images(r.imageIds), rejectedAt: r.rejectedAt, rejectReason: r.rejectReason }))
      : [],
    actions: boosterActions(o, c.me.id),
  }
}

// 买家看的字段（白名单）
const BUYER_KEYS = [
  'offlineService',
  'id',
  'userId',
  'status',
  'quantity',
  'amount',
  'remark',
  'createdAt',
  'expireAt',
  'releasedAt',
  'paidAt',
  'deliveredAt',
  'cancelledAt',
  'cancelReason',
  'refundFrom',
  'refundRequestedAt',
  'refundReason',
  'refundRejectedAt',
  'refundRejectReason',
  'refundedAt',
  'deliverables',
  'dispatchedAt',
  'acceptedAt',
  'startedAt',
]

/**
 * 买家看的订单：看不到打手是谁、卡密编号、后台备注、分成；处理记录只给买家能看的那些条。
 * 服务单：完成过就带最后一次报单（说明 + 截图）；派过单就带负责客服的联系方式。
 */
export function buyerOrderView(o, c, detail = false) {
  const v = preferredView(o)
  for (const k of BUYER_KEYS) v[k] = o[k]
  if (c.real) {
    v.version = o.version
    if (detail) Object.assign(v, bookingDetails(o))
  }
  v.goods = { ...o.goods, image: c.orderImage(o) }
  v.form = maskedForm(o, c)
  v.canCancel = canCancel(o)
  v.canRefund = canRefund(o, c.settings, c.now)
  // 历史订单也使用当前的买家文案，保留原始审核记录和退回重派的提示。
  v.events = (o.events || []).filter((e) => !e.hide).map((e) => {
    const reassign = e.kind === 'reject' && e.buyer === REPORT_BUYER_TEXT.reassign
    const text = reassign ? e.buyer : REPORT_BUYER_TEXT[e.kind] || e.buyer || e.text
    return { at: e.at, text }
  })
  if (isService(o)) {
    const reports = o.reports || []
    const last = reports[reports.length - 1]
    v.report = o.deliveredAt && last ? { at: last.at, text: last.text, images: detail ? c.images(last.imageIds) : [] } : null
    v.reportedAt = last && !last.rejectedAt ? last.at : null
    const cs = c.staffById.get(o.csId)
    v.cs = cs ? { name: cs.name, contact: cs.contact || '' } : null
  }
  return v
}

/** 买家信息（带 VIP 等级） */
export function buyerInfo(users, sums, thresholds, staffById, profiles) {
  const byId = new Map(users.map((u) => [u.id, u]))
  return (userId) => {
    const u = byId.get(userId)
    const profile = profiles?.get(userId)
    const spent = (sums.get(userId) || EMPTY_SUMMARY).spent
    return {
      id: userId,
      nickname: (u?.managed && profile?.nickname) || u?.nickname || '已注销用户',
      ...(u?.avatar && { avatar: u.avatar }),
      ...(profile?.avatar && { kookAvatar: profile.avatar }),
      avatarColor: u?.avatarColor || '#909399',
      status: u?.status || 'active',
      vipLevel: vipLevelOf(spent, thresholds, u?.vipFloor),
      ...(u?.familyLockedAt != null && { vipFamily: lockedFamily(u, staffById) }),
    }
  }
}

/** 视图要用的上下文：设置、当前员工；买家汇总、员工表、截图都是用到时才读 */
export function viewContext(ctx, me = null) {
  const settings = ctx.settings()
  let buyer = null
  let images = null
  let staffById = null
  let covers = null
  let partner
  return {
    settings,
    real: ctx.real,
    now: ctx.now(),
    orderImage(o) {
      if (o.goods.image || !o.demo) return publicImage(o.goods.image)
      if (!covers) covers = new Map(ctx.load('goods').map((g) => [g.id, g.image]))
      return publicImage(covers.get(o.goods.id))
    },
    me,
    get partner() {
      if (partner === undefined) partner = me?.role === 'booster' ? partnerOf(ctx, me.id) : null
      return partner
    },
    get staffById() {
      if (!staffById) staffById = new Map(ctx.load('staff').map((s) => [s.id, s]))
      return staffById
    },
    buyer(userId) {
      if (!buyer) buyer = buyerInfo(ctx.load('users'), summarizeByUser(ctx.load('orders')), settings.vipThresholds, this.staffById, profilesByBuyer(ctx))
      return buyer(userId)
    },
    images(ids) {
      if (!ids || !ids.length) return []
      if (!images) images = imageResolver(ctx.load('images'))
      return images(ids)
    },
  }
}
