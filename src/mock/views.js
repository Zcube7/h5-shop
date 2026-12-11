// 订单按角色给不同的视图，都是白名单：管理员 / 客服、打手、买家各一份。
// 列表、详情和每个操作的返回结果都要经过这里，别直接把存储里的订单返回出去。
import { ORDER_STATUS as S, SERVICE_STATUSES } from '../constants/order.js'
import { canRefund } from './orders.js'
import { publicImage } from './placeholder.js'
import { EMPTY_SUMMARY, isIncomeOrder, splitAmount, summarizeByUser, vipLevelOf } from './stats.js'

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

/** 管理员 / 客服在这单上能做的操作（页面按它显示按钮，接口里还会再校验一遍） */
export function staffActions(o, me) {
  const admin = me.role === 'admin'
  const a = []
  if (o.status === S.PENDING) a.push('cancel')
  else if (o.status === S.DISPATCHING) a.push('dispatch')
  else if (o.status === S.ASSIGNED) a.push('redispatch', 'withdraw')
  else if (o.status === S.SERVING) a.push('withdraw')
  else if (o.status === S.CONFIRMING) a.push('confirm', 'reject')
  else if (o.status === S.DELIVERING) a.push(o.goods.deliverMode === 'card' ? 'deliverStock' : 'deliver')
  else if (o.status === S.REFUNDING) a.push('review')
  if (o.status === S.DELIVERING && o.goods.deliverMode === 'card') a.push('deliver')
  if (admin && (o.status === S.DELIVERING || o.status === S.COMPLETED || SERVICE_STATUSES.includes(o.status))) a.push('refund')
  if (admin && isService(o) && (SERVICE_STATUSES.includes(o.status) || o.status === S.COMPLETED || o.status === S.REFUNDING)) a.push('split')
  a.push('remark')
  return a
}

/** 打手在这单上能做的操作；退款审核中暂停服务，什么都不能做 */
export function boosterActions(o) {
  if (o.status === S.ASSIGNED) return ['accept', 'decline']
  if (o.status === S.SERVING) return ['report', 'giveUp']
  return []
}

const who = (st) => (st ? { id: st.id, name: st.name } : null)

/**
 * 管理员 / 客服看的订单：完整信息 + 买家、负责客服、打手、分成、能做的操作。
 * c = { buyer(userId), settings, now, me, staffById, images(ids) }；detail = true 时报单带截图
 */
export function staffOrderView(o, c, detail = false) {
  const v = {
    ...o,
    goods: { ...o.goods, image: publicImage(o.goods.image) },
    buyer: c.buyer(o.userId),
    canRefund: canRefund(o, c.settings, c.now),
    cs: who(c.staffById.get(o.csId)),
    booster: who(c.staffById.get(o.boosterId)),
    split: isService(o) ? splitAmount(o) : 0, // 打手这单的分成（完成后才计入收入）
    incomeCounted: isIncomeOrder(o),
    actions: staffActions(o, c.me),
    reports: (o.reports || []).map((r) => ({ ...r, images: detail ? c.images(r.imageIds) : [] })),
  }
  return v
}

/** 打手这单在哪个页签：退款审核中的按申请前的状态算 */
export const boosterStage = (o) => (o.status === S.REFUNDING ? o.refundFrom : o.status)

/**
 * 打手看的订单：看不到买家是谁、买家留言、处理记录、仅客服的字段；
 * 账号密码（接单后可见）只在进行中时给。
 */
export function boosterOrderView(o, c, detail = false) {
  const serving = o.status === S.SERVING
  const cs = c.staffById.get(o.csId)
  const reports = o.reports || []
  const last = reports[reports.length - 1]
  return {
    id: o.id,
    status: o.status,
    stage: boosterStage(o),
    paused: o.status === S.REFUNDING,
    goods: { id: o.goods.id, title: o.goods.title, image: publicImage(o.goods.image), categoryId: o.goods.categoryId, unit: o.goods.unit || '' },
    quantity: o.quantity,
    form: (o.form || [])
      .filter((f) => f.visible === 'booster' || (f.visible === 'serving' && serving))
      .map((f) => ({ label: f.label, value: f.value, visible: f.visible })),
    hasSecret: (o.form || []).some((f) => f.visible === 'serving'),
    dispatchNote: o.dispatchNote,
    orderTypeName: o.orderTypeName,
    ratio: o.ratio,
    split: splitAmount(o),
    incomeCounted: isIncomeOrder(o),
    paidAt: o.paidAt,
    dispatchedAt: o.dispatchedAt,
    acceptedAt: o.acceptedAt,
    completedAt: o.deliveredAt,
    refundedAt: o.refundedAt,
    stateAt: o.stateAt,
    cs: cs ? { name: cs.name, contact: cs.contact } : null,
    // 进行中且上一次报单被驳回：卡片上直接显示驳回原因
    lastReject: serving && last?.rejectedAt ? { at: last.rejectedAt, reason: last.rejectReason } : null,
    reports: detail
      ? reports.map((r) => ({ at: r.at, text: r.text, images: c.images(r.imageIds), rejectedAt: r.rejectedAt, rejectReason: r.rejectReason }))
      : [],
    actions: boosterActions(o),
  }
}

// 买家看的字段（白名单）
const BUYER_KEYS = [
  'id',
  'userId',
  'status',
  'quantity',
  'amount',
  'remark',
  'createdAt',
  'expireAt',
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
]

/**
 * 买家看的订单：看不到打手是谁、卡密编号、后台备注、分成；处理记录只给买家能看的那些条。
 * 服务单：完成过就带最后一次报单（说明 + 截图）；派过单就带负责客服的联系方式。
 */
export function buyerOrderView(o, c, detail = false) {
  const v = {}
  for (const k of BUYER_KEYS) v[k] = o[k]
  v.goods = { ...o.goods, image: publicImage(o.goods.image) }
  v.form = (o.form || []).map((f) => (f.cleared ? { label: f.label, value: '', visible: f.visible, cleared: true } : { label: f.label, value: f.value, visible: f.visible }))
  v.canRefund = canRefund(o, c.settings, c.now)
  v.events = (o.events || []).filter((e) => !e.hide).map((e) => ({ at: e.at, text: e.buyer || e.text }))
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
export function buyerInfo(users, sums, thresholds) {
  const byId = new Map(users.map((u) => [u.id, u]))
  return (userId) => {
    const u = byId.get(userId)
    const spent = (sums.get(userId) || EMPTY_SUMMARY).spent
    return {
      id: userId,
      nickname: u?.nickname || '已注销用户',
      avatarColor: u?.avatarColor || '#909399',
      status: u?.status || 'active',
      vipLevel: vipLevelOf(spent, thresholds),
    }
  }
}

/** 视图要用的上下文：设置、当前员工；买家汇总、员工表、截图都是用到时才读 */
export function viewContext(ctx, me = null) {
  const settings = ctx.settings()
  let buyer = null
  let images = null
  let staffById = null
  return {
    settings,
    now: ctx.now(),
    me,
    get staffById() {
      if (!staffById) staffById = new Map(ctx.load('staff').map((s) => [s.id, s]))
      return staffById
    },
    buyer(userId) {
      if (!buyer) buyer = buyerInfo(ctx.load('users'), summarizeByUser(ctx.load('orders')), settings.vipThresholds)
      return buyer(userId)
    },
    images(ids) {
      if (!ids || !ids.length) return []
      if (!images) images = imageResolver(ctx.load('images'))
      return images(ids)
    },
  }
}
