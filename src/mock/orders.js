// 订单规则：状态机、超时取消、卡密锁定 / 释放 / 售出、交付、退款审核、陪玩服务单的派单 / 接单 / 开工 / 报单 / 确认。
// 换成真后端后，这些规则应由服务端实现，页面只认接口返回的结果。
import { ERR } from '../api/errors.js'
import { ORDER_STATUS as S, SERVICE_STATUSES } from '../constants/order.js'
import { ROLE_TEXT } from '../constants/staff.js'
import { demoFormValues } from '../utils/demoForm.js'
import { preferredBoostersOf } from '../utils/orderBoosters.js'
import { servicePrice } from '../constants/vip.js'
import { availableBoosters, bookingStaff, quoteService } from './booking.js'
import { acceptedBoosterIds, assignedBoosterIds, readDispatchIds } from './dispatch.js'
import { realFormField } from './seed.js'
import { ALNUM, DAY, DIGITS, fail, inRange, isImageData, isStoredImage, MINUTE, orderStamp, textLen, toInt, trimStr } from './util.js'

/** 默认付款时限；实际以设置里的 payTimeoutMin 为准 */
export const PAY_TIMEOUT_MS = 15 * MINUTE

export const REPORT_BUYER_TEXT = {
  report: '正在结单',
  reject: '打手继续服务',
  reassign: '正在为你重新安排打手',
  confirm: '已结单',
}

// 允许的状态跳转（各操作还会先检查自己要求的起始状态，这张表是第二道保险）
export const TRANSITIONS = {
  [S.PENDING]: [S.COMPLETED, S.DELIVERING, S.DISPATCHING, S.CANCELLED],
  [S.DISPATCHING]: [S.ASSIGNED, S.CANCELLED, S.REFUNDING, S.REFUNDED],
  [S.ASSIGNED]: [S.AWAITING_START, S.DISPATCHING, S.REFUNDING, S.REFUNDED],
  [S.AWAITING_START]: [S.SERVING, S.DISPATCHING, S.REFUNDING, S.REFUNDED],
  [S.SERVING]: [S.CONFIRMING, S.DISPATCHING, S.REFUNDING, S.REFUNDED], // 报单 / 退单或撤回
  [S.CONFIRMING]: [S.COMPLETED, S.SERVING, S.REFUNDING, S.REFUNDED], // 确认 / 驳回
  [S.DELIVERING]: [S.COMPLETED, S.REFUNDING, S.REFUNDED],
  [S.COMPLETED]: [S.REFUNDING, S.REFUNDED],
  // 同意 → 已退款；拒绝 / 撤销 → 回到申请前（打手已停用的服务单回到待派单）
  [S.REFUNDING]: [S.REFUNDED, S.COMPLETED, S.DELIVERING, ...SERVICE_STATUSES],
  [S.CANCELLED]: [],
  [S.REFUNDED]: [],
}

const STATE_MSG = {
  [S.PENDING]: '订单尚未支付',
  [S.DISPATCHING]: '订单正在等待派单',
  [S.ASSIGNED]: '订单已派给打手，正在等待接单',
  [S.AWAITING_START]: '打手已接单，等待客服开始服务',
  [S.SERVING]: '打手正在服务中',
  [S.CONFIRMING]: '订单正在结单',
  [S.DELIVERING]: '订单正在等待发货',
  [S.COMPLETED]: '订单已完成',
  [S.REFUNDING]: '订单正在退款审核中',
  [S.CANCELLED]: '订单已取消',
  [S.REFUNDED]: '订单已退款',
}

/** 要求订单处于某些状态，否则 409 */
export function expectStatus(order, ...allowed) {
  if (!allowed.includes(order.status)) fail(ERR.STATE, STATE_MSG[order.status] || '订单状态不允许这个操作')
}

export function transition(order, to) {
  if (!TRANSITIONS[order.status]?.includes(to)) fail(ERR.STATE, STATE_MSG[order.status] || '订单状态不允许这个操作')
  order.status = to
}

/** 线下服务直接进入待派单，是否先开放大厅报名由客服决定。 */
export function canRelease(o) {
  return o.offlineService === true && o.goods?.deliverMode === 'service' && o.status === S.DISPATCHING && o.releasedAt == null
}

export function canCancel(o) {
  return o.offlineService
    ? o.status === S.DISPATCHING && o.firstStartedAt == null
    : o.status === S.PENDING
}

/** 员工的显示名：「客服 小美」 */
export const staffLabel = (st) => (st ? `${ROLE_TEXT[st.role] || ''} ${st.name}`.trim() : '')

/**
 * 处理记录。opts：
 * by = 操作的员工（记下名字和编号，统计业绩用）；kind = 操作类型（dispatch、accept、report、confirm……）；
 * buyer = 买家看到的说法（不写就和 text 一样）；hide = 买家看不到这一条
 */
export function addEvent(order, at, text, opts = {}) {
  if (!Array.isArray(order.events)) order.events = []
  const e = { at, text }
  if (opts.by) {
    e.by = staffLabel(opts.by)
    e.byId = opts.by.id
  }
  if (opts.kind) e.kind = opts.kind
  if (opts.hide) e.hide = true
  else if (opts.buyer) e.buyer = opts.buyer
  order.events.push(e)
}

/** 新订单的完整字段（演示历史订单也用它，保证形状一致） */
export function blankOrder(fields) {
  return {
    id: '',
    userId: '',
    status: S.PENDING,
    goods: null,
    quantity: 1,
    amount: 0,
    remark: '',
    form: [], // 下单信息 [{ label, value, visible }]
    createdAt: 0,
    expireAt: 0,
    paidAt: null,
    deliveredAt: null, // 交付 / 完成时间（服务单 = 管理员确认的时间）
    cancelledAt: null,
    cancelReason: '',
    refundFrom: null,
    refundRequestedAt: null,
    refundReason: '',
    refundRejectedAt: null,
    refundRejectReason: '',
    refundedAt: null,
    deliverables: [],
    cardIds: [],
    adminRemark: '',
    // 陪玩服务
    orderType: '',
    orderTypeName: '',
    ratio: 0, // 打手分成比例（%）
    csId: '', // 负责客服（最后一次派单的人）
    boosterId: '', // 首位打手。旧订单没有 boosterIds、acceptedBoosterIds，由 dispatch.js 兼容读取。
    dispatchNote: '',
    dispatchedAt: null,
    acceptedAt: null,
    reports: [], // 每次报单 [{ at, text, imageIds, rejectedAt, rejectReason }]
    stateAt: null, // 进入当前状态的时间（算等待时长）
    events: [],
    ...fields,
  }
}

/** 下单时的商品快照：之后商品改价、改名、删除都不影响这笔订单 */
export function goodsSnapshot(g) {
  const snap = { id: g.id, title: g.title, image: g.image, price: g.price, categoryId: g.categoryId, deliverMode: g.deliver.mode }
  if (g.deliver.mode === 'service') snap.unit = g.deliver.unit
  return snap
}

/** 实际下单与示例订单共用，档位、会员价及限购记录与生成时的报价一致。 */
export function serviceOptionSnapshot(quote, item, preferredBoosters = []) {
  return {
    ...servicePrice(item, preferredBoosters),
    basePrice: item.price, vipLevel: quote.vip.level, weeklyBenefit: !!item.weeklyBenefit,
    optionId: item.id, optionGroup: item.group, optionLabel: item.label,
  }
}

// 旧客户端只提交一人。新旧字段同时出现时，单人字段只能指向名单首位。
function readPreferredIds(id, ids) {
  const hasSingle = id != null && id !== ''
  if (ids === undefined) ids = hasSingle ? [id] : []
  if (!Array.isArray(ids) || ids.length > 2 || new Set(ids).size !== ids.length ||
      Array.from(ids).some((value) => typeof value !== 'string' || !value.trim())) {
    fail(ERR.BAD_REQUEST, '意向打手最多选 2 名，不能重复')
  }
  if (hasSingle && id !== ids[0]) fail(ERR.BAD_REQUEST, '意向打手名单不一致，请重新选择')
  return ids
}

/** 线下订单开工前只能取消，开工后可申请由客服线下处理的售后。 */
export function canRefund(order, settings, now) {
  if (!settings.refundEnabled || (order.offlineService && order.firstStartedAt == null)) return false
  if (order.status === S.DELIVERING || SERVICE_STATUSES.includes(order.status)) return true
  if (order.status === S.COMPLETED) return now - (order.deliveredAt ?? order.paidAt) <= settings.refundDays * DAY
  return false
}

export function canEditTeamCode(order) {
  return !!order.teamCode && [S.DISPATCHING, S.ASSIGNED, S.AWAITING_START, S.SERVING].includes(order.status)
}

function requiredText(value, label) {
  const text = typeof value === 'string' ? value.trim() : ''
  if (!text || textLen(text) > 50) fail(ERR.BAD_REQUEST, label + '需填写 1 到 50 个字')
  return text
}

// KOOK 只用于客服代客下单：顾客在 KOOK 上找客服，联系方式就是顾客的 KOOK 昵称。
function bookingDetails(contactType, contact, gameId, teamCode, kook = false) {
  if (!['qq', 'wechat', ...(kook ? ['kook'] : [])].includes(contactType)) fail(ERR.BAD_REQUEST, kook ? '请选择 KOOK、QQ 或微信' : '请选择 QQ 或微信')
  return {
    contactType,
    contact: requiredText(contact, '联系方式'),
    gameId: requiredText(gameId, '游戏 ID'),
    teamCode: requiredText(teamCode, '组队码'),
  }
}

/** 终态清除组队码，以及旧版仅在服务中展示的敏感字段。 */
export function clearSecrets(order) {
  if ('teamCode' in order) order.teamCode = ''
  for (const f of order.form || []) {
    if (f.visible === 'serving' && f.value) {
      f.value = ''
      f.cleared = true
    }
  }
}

/** 按下单信息的字段定义读买家填的值（values 和字段按顺序对应） */
export function readOrderForm(defs, values) {
  const list = Array.isArray(values) ? values : []
  return (defs || []).map((f, i) => {
    const value = trimStr(list[i])
    if (f.required && !value) fail(ERR.BAD_REQUEST, `请填写${f.label}`)
    if (textLen(value) > 50) fail(ERR.BAD_REQUEST, `${f.label}最多 50 个字`)
    return { label: f.label, value, visible: f.visible }
  })
}

/** 商品的默认订单类型；类型被删了就用第一个 */
export function pickOrderType(types, id) {
  return types.find((t) => t.id === id) || types[0] || { id: '', name: '', ratio: 0 }
}

const groupTitle = (i, count) => (count > 1 ? `第 ${i + 1} 份` : '')

/** 订单占着的卡密放回可售（取消、超时） */
function releaseCards(cards, order) {
  for (const c of cards) {
    if (c.orderId === order.id && c.status === 'locked') {
      c.status = 'unused'
      c.orderId = ''
    }
  }
}

// 正式版还可回传服务端已经保存的截图地址。
const MAX_REPORT_IMAGES = 6
const MAX_IMAGE_CHARS = 400_000

function readReportImages(list, real) {
  const arr = Array.isArray(list) ? list : []
  if (arr.length > MAX_REPORT_IMAGES) fail(ERR.BAD_REQUEST, `截图最多 ${MAX_REPORT_IMAGES} 张`)
  return arr.map((x) => {
    const url = String(x?.url ?? x ?? '')
    if (url.length > MAX_IMAGE_CHARS) fail(ERR.BAD_REQUEST, '截图太大了，请换一张或压缩后再传')
    const valid = real ? isStoredImage(url) || isImageData(url) : /^data:image\/(jpeg|png|webp);base64,/.test(url)
    if (!valid) fail(ERR.BAD_REQUEST, '截图只支持 JPG、PNG、WebP')
    return url
  })
}

function readReason(reason, what, required = true) {
  const r = trimStr(reason)
  if (required && !r) fail(ERR.BAD_REQUEST, `请填写${what}`)
  if (textLen(r) > 100) fail(ERR.BAD_REQUEST, `${what}最多 100 个字`)
  return r
}

export function createOrderService(ctx) {
  const { now, randStr } = ctx

  function newOrderId(orders) {
    const stamp = orderStamp(now())
    let id
    do id = `${stamp}${randStr(4, DIGITS)}`
    while (orders.some((o) => o.id === id))
    return id
  }

  /** 每次请求开头调用：超时未付的改成已取消，并放回锁定的卡密（假数据里不需要定时器） */
  function settleExpired() {
    const t = now()
    const orders = ctx.load('orders')
    const expired = orders.filter((o) => o.status === S.PENDING && o.expireAt != null && t >= o.expireAt)
    if (!expired.length) return
    const cards = ctx.load('cards')
    for (const o of expired) {
      o.status = S.CANCELLED
      o.cancelledAt = o.expireAt
      o.cancelReason = '超时未支付，系统自动取消'
      addEvent(o, o.expireAt, '超时未支付，系统自动取消')
      clearSecrets(o)
      releaseCards(cards, o)
    }
    ctx.save('orders', orders)
    ctx.save('cards', cards)
  }

  /**
   * 唯一的自动交付入口：付款成功后调用。
   * 返回 true = 已交付（订单进已完成）；false = 需要人工发货（订单进待发货）。
   * 接真支付后，由支付回调来调用它，页面不用改。
   */
  function deliverOrder(order, goods, cards) {
    const mode = order.goods.deliverMode
    const t = now()
    if (!goods || mode === 'manual' || mode === 'service') return false

    if (mode === 'fixed') {
      order.deliverables = [{ title: '', fields: goods.deliver.content.map(({ label, value }) => ({ label, value })) }]
      order.deliveredAt = t
      return true
    }

    // 卡密：先用下单时锁定的；锁定的被作废了等极端情况，再从可售里补
    let mine = cards.filter((c) => c.orderId === order.id && c.status === 'locked')
    if (mine.length < order.quantity) {
      const more = cards.filter((c) => c.goodsId === goods.id && c.status === 'unused').slice(0, order.quantity - mine.length)
      mine = mine.concat(more)
    }
    if (mine.length < order.quantity) {
      releaseCards(cards, order)
      return false
    }
    const fields = goods.deliver.fields
    for (const c of mine) {
      c.status = 'sold'
      c.orderId = order.id
      c.soldAt = t
    }
    order.cardIds = mine.map((c) => c.id)
    order.deliverables = mine.map((c, i) => ({
      title: groupTitle(i, order.quantity),
      fields: fields.map((label, j) => ({ label, value: c.values[j] ?? '' })),
    }))
    order.deliveredAt = t
    return true
  }

  // ---------- 读写小工具 ----------
  function findOrder(orders, orderId, userId) {
    const o = orders.find((x) => x.id === orderId && (!userId || x.userId === userId))
    if (!o) fail(ERR.NOT_FOUND, '订单不存在')
    return o
  }

  /** 改一笔订单：读出 → fn 修改 → 写回。fn 拿到 (order, data) */
  function mutate(orderId, userId, fn) {
    const data = { orders: ctx.load('orders'), cards: null, goods: null, staff: null }
    const o = findOrder(data.orders, orderId, userId)
    const lazy = {
      get cards() {
        if (!data.cards) data.cards = ctx.load('cards')
        return data.cards
      },
      get goods() {
        if (!data.goods) data.goods = ctx.load('goods')
        return data.goods
      },
      // 员工只读不写
      get staff() {
        if (!data.staff) data.staff = ctx.load('staff')
        return data.staff
      },
    }
    fn(o, lazy)
    ctx.save('orders', data.orders)
    if (data.cards) ctx.save('cards', data.cards)
    if (data.goods) ctx.save('goods', data.goods)
    return o
  }

  function addSales(goodsList, goodsId, delta) {
    const g = goodsList.find((x) => x.id === goodsId)
    if (g) g.sales = Math.max(0, (g.sales || 0) + delta)
  }

  /** 拒绝退款 / 买家撤销：回到申请前的状态。服务单的打手如果已停用，回到待派单 */
  function restoreAfterRefund(o, t, staff) {
    const to = o.refundFrom || S.COMPLETED
    o.refundFrom = null
    if ([S.ASSIGNED, S.AWAITING_START, S.SERVING].includes(to) && !teamActive(o, staff)) return backToQueue(o, t)
    transition(o, to)
    if (SERVICE_STATUSES.includes(to)) o.stateAt = t
  }

  // ---------- 买家操作 ----------
  // assisted：客服代客下单时传入下单的员工。订单仍记在顾客的买家账号下，另记下单的员工。
  // adminRemark：代客下单时客服写的内部备注，只有后台能看到（买家留言 remark 买家自己能看到）。
  function createOrder(userId, {
    goodsId, quantity = 1, remark = '', form, optionId = '', preferredBoosterId, preferredBoosterIds, expectedAmount, deferPayment,
    contactType, contact, gameId, teamCode,
  } = {}, { assisted = null, adminRemark = '' } = {}) {
    const user = ctx.load('users').find((u) => u.id === userId)
    if (!user) fail(ERR.NOT_FOUND, '用户不存在')
    if (user.status === 'disabled') fail(ERR.FORBIDDEN, '账号已被限制下单，请联系客服')

    const goodsList = ctx.load('goods')
    const g = goodsList.find((x) => x.id === goodsId && !x.deleted)
    if (!g) fail(ERR.NOT_FOUND, '商品不存在或已下架')
    if (g.status !== 'on' || !ctx.load('categories').some((c) => c.id === g.categoryId && c.visible)) fail(ERR.STATE, '商品已下架')
    const service = g.deliver.mode === 'service'
    if (ctx.real && !service) fail(ERR.BAD_REQUEST, '本店只支持陪玩服务')
    const details = ctx.real || assisted ? bookingDetails(contactType, contact, gameId, teamCode, !!assisted) : null
    const min = service ? g.deliver.min || 1 : 1
    const qty = Number(quantity)
    if (!Number.isInteger(qty) || qty < min || qty > g.limit) fail(ERR.BAD_REQUEST, `购买数量需在 ${min} ~ ${g.limit} 之间`)
    if (textLen(remark) > 50) fail(ERR.BAD_REQUEST, '备注最多 50 个字')
    if (textLen(adminRemark) > 200) fail(ERR.BAD_REQUEST, '后台备注最多 200 个字')
    const orders = ctx.load('orders')
    const t = now()
    const settings = ctx.settings()
    const snapshot = goodsSnapshot(g)
    let preferredBoosters = []
    if (!service && (g.minVip || g.userLimit)) {
      const rule = quoteService(g, orders, user, settings, t).options[0]
      if (rule?.blocked) fail(ERR.STATE, rule.blocked)
      if (rule && qty > rule.max) fail(ERR.STATE, `本次最多可购买 ${rule.max} 件`)
    }
    if (service) {
      const quote = quoteService(g, orders, user, settings, t)
      if (!quote.options.length) fail(ERR.STATE, '暂无可选价位')
      const item = quote.options.find((o) => o.id === optionId)
      if (!item) fail(ERR.STATE, '请重新选择有效价位')
      if (item.blocked) fail(ERR.STATE, item.blocked)
      if (qty > item.max) fail(ERR.STATE, `本次最多可购买 ${item.max} ${g.deliver.unit}`)
      const ids = readPreferredIds(preferredBoosterId, preferredBoosterIds)
      if (ids.length) {
        const available = availableBoosters(bookingStaff(ctx), orders, g.categoryId, user, quote.vip.level)
        // 按买家选择的顺序保存当时的昵称和小家庭标记，不复制头像等资料。
        preferredBoosters = ids.map((id) => {
          const member = available.find((s) => s.id === id)
          if (!member) fail(ERR.STATE, '所选打手当前无法接单，请重新选择或不指定')
          return { id, name: member.name, family: member.family }
        })
      }
      Object.assign(snapshot, serviceOptionSnapshot(quote, item, preferredBoosters))
    }
    if (!(snapshot.price > 0)) fail(ERR.STATE, '商品尚未定价')
    const amount = snapshot.price * qty
    if (expectedAmount !== undefined && expectedAmount !== amount) fail(ERR.STATE, '价格已更新，请重新确认')
    // 在售服务由目录标记，客户端不能通过省略参数或传 false 打开模拟支付。
    const offlineService = service && (ctx.real || g.offlineService === true || deferPayment === true || !!g.options?.length)
    const legacyForm = form === undefined && !offlineService
    const defs = ctx.real ? (g.deliver.form || []).filter(realFormField) : g.deliver.form
    if (ctx.real && form !== undefined && (!Array.isArray(form) || form.length > defs.length)) {
      fail(ERR.BAD_REQUEST, '下单信息已变化，请刷新后重试')
    }
    const formValues = readOrderForm(defs, legacyForm ? demoFormValues(defs) : form)
    const order = blankOrder({
      id: newOrderId(orders),
      userId,
      ...(ctx.real && { version: 1, ...details }),
      goods: snapshot,
      quantity: qty,
      amount,
      ...(offlineService && { offlineService: true, status: S.DISPATCHING, stateAt: t, firstStartedAt: null }),
      ...(details && !ctx.real && details),
      preferredBoosters,
      preferredBooster: preferredBoosters[0] || null,
      ...(assisted && { assistedBy: { id: assisted.id, name: assisted.name } }),
      remark: trimStr(remark),
      adminRemark: trimStr(adminRemark),
      form: formValues,
      createdAt: t,
      expireAt: offlineService ? null : t + settings.payTimeoutMin * MINUTE,
    })
    if (service) {
      const type = pickOrderType(settings.orderTypes, g.deliver.orderType)
      Object.assign(order, { orderType: type.id, orderTypeName: type.name, ratio: type.ratio, startedAt: null })
    }

    let cards = null
    if (g.deliver.mode === 'card') {
      // 下单就锁定卡密：待付款期间别人买不走，取消或超时再放回
      cards = ctx.load('cards')
      const free = cards.filter((c) => c.goodsId === g.id && c.status === 'unused')
      if (free.length < qty) fail(ERR.STATE, free.length ? `库存不足，仅剩 ${free.length} 件` : '商品已售罄')
      for (const c of free.slice(0, qty)) {
        c.status = 'locked'
        c.orderId = order.id
      }
      order.cardIds = free.slice(0, qty).map((c) => c.id)
    }
    addEvent(order, t, assisted ? '客服代客下单' : '提交订单', assisted ? { by: assisted, buyer: '客服已为你提交预约' } : undefined)
    if (offlineService) addEvent(order, t, '等待客服派单', { buyer: '正在为你安排打手' })
    orders.unshift(order)
    ctx.save('orders', orders)
    if (cards) ctx.save('cards', cards)
    return order
  }

  // 普通商品和旧版待付款订单沿用原有支付、交付逻辑。
  function recordPayment(o, data) {
    const t = now()
    o.paidAt = t
    addEvent(o, t, '支付成功')
    if (o.goods.deliverMode === 'service') {
      transition(o, S.DISPATCHING)
      o.stateAt = t
      addEvent(o, t, '等待客服派单', { buyer: '正在为你安排打手' })
    } else {
      const goods = data.goods.find((g) => g.id === o.goods.id)
      if (deliverOrder(o, goods, data.cards)) {
        transition(o, S.COMPLETED)
        addEvent(o, t, '已自动发货')
      } else {
        transition(o, S.DELIVERING)
        addEvent(o, t, o.goods.deliverMode === 'manual' ? '等待商家发货' : '卡密不足，转人工发货')
      }
    }
    addSales(data.goods, o.goods.id, o.quantity)
  }

  function pay(userId, orderId) {
    return mutate(orderId, userId, (o, data) => {
      expectStatus(o, S.PENDING)
      if (o.offlineService) fail(ERR.STATE, '线下服务不支持在线支付')
      recordPayment(o, data)
    })
  }

  function release(orderId, me, { expectedAmount, size }) {
    return mutate(orderId, null, (o) => {
      if (!canRelease(o)) fail(ERR.STATE, '当前订单不能开放报名')
      if (!Number.isSafeInteger(expectedAmount) || expectedAmount <= 0) fail(ERR.BAD_REQUEST, '请提供准确的订单金额（分）')
      if (expectedAmount !== o.amount) fail(ERR.STATE, '订单金额不一致，请重新核对')
      if (![1, 2].includes(size)) fail(ERR.BAD_REQUEST, '需要人数只能为 1 或 2')
      if (preferredBoostersOf(o).length > size) fail(ERR.STATE, '需要人数不能少于买家指定人数')
      o.releasedAt = now()
      o.hallSize = size
      addEvent(o, o.releasedAt, `开放 ${size} 人单报名`, { by: me, kind: 'release', buyer: '客服已开放打手报名' })
    })
  }

  function cancel(userId, orderId, reason = '用户主动取消', by = null) {
    return mutate(orderId, userId, (o, data) => {
      if (!canCancel(o)) fail(ERR.STATE, '当前订单不能取消')
      transition(o, S.CANCELLED)
      delete o.hallEntries
      o.cancelledAt = now()
      o.cancelReason = reason
      addEvent(o, o.cancelledAt, reason, { by })
      clearSecrets(o)
      if (!o.offlineService) releaseCards(data.cards, o)
    })
  }

  function requestRefund(userId, orderId, reason = '') {
    const s = ctx.settings()
    return mutate(orderId, userId, (o) => {
      expectStatus(o, S.DELIVERING, S.COMPLETED, ...SERVICE_STATUSES)
      if (o.offlineService && o.firstStartedAt == null) fail(ERR.STATE, '服务尚未开始，如需取消请联系客服')
      if (!s.refundEnabled) fail(ERR.STATE, '本店暂不支持申请退款，请联系客服')
      const t = now()
      if (!canRefund(o, s, t)) fail(ERR.STATE, `已超过退款期限（完成后 ${s.refundDays} 天内可申请）`)
      if (textLen(reason) > 50) fail(ERR.BAD_REQUEST, '退款原因最多 50 个字')
      o.refundFrom = o.status
      transition(o, S.REFUNDING)
      o.refundRequestedAt = t
      o.refundReason = trimStr(reason) || '用户申请退款'
      o.refundRejectReason = ''
      o.refundRejectedAt = null
      addEvent(o, t, `${o.offlineService ? '申请售后' : '申请退款'}：${o.refundReason}`)
    })
  }

  // 客服代顾客登记售后：顾客在 KOOK 上找客服，或订单记在不能登录的代管账号下。
  // 只登记，结果仍走「审核售后」。不受“允许申请售后”开关和期限限制，原因必填。
  function staffRequestRefund(orderId, reason = '', by = null) {
    return mutate(orderId, null, (o) => {
      if (!o.offlineService) fail(ERR.STATE, '只有陪玩服务单可以代登记售后')
      expectStatus(o, S.COMPLETED, ...SERVICE_STATUSES)
      if (o.firstStartedAt == null) fail(ERR.STATE, '服务还没开始，请先撤回派单再取消订单')
      const r = trimStr(reason)
      if (!r) fail(ERR.BAD_REQUEST, '请填写售后原因')
      if (textLen(r) > 50) fail(ERR.BAD_REQUEST, '售后原因最多 50 个字')
      const t = now()
      o.refundFrom = o.status
      transition(o, S.REFUNDING)
      o.refundRequestedAt = t
      o.refundReason = r
      o.refundRejectReason = ''
      o.refundRejectedAt = null
      addEvent(o, t, `客服代登记售后：${r}`, { by, buyer: `客服已为你登记售后：${r}` })
    })
  }

  function cancelRefund(userId, orderId) {
    return mutate(orderId, userId, (o, data) => {
      expectStatus(o, S.REFUNDING)
      const t = now()
      restoreAfterRefund(o, t, data.staff)
      addEvent(o, t, o.offlineService ? '买家撤销售后申请' : '买家撤销退款申请')
    })
  }

  // 只记录修改人和时间，组队码本身不进入任何处理记录。
  function updateTeamCode(userId, { orderId, teamCode, version }, me = null) {
    if (!ctx.real || (me ? !['cs', 'admin'].includes(me.role) : !userId)) fail(ERR.FORBIDDEN, '无权修改组队码')
    return mutate(orderId, userId, (o) => {
      if (!Number.isSafeInteger(version) || version < 1) fail(ERR.BAD_REQUEST, '请提供订单版本')
      if (o.version !== version) fail(ERR.STATE, '订单已更新，请刷新后重试')
      if (!canEditTeamCode(o)) fail(ERR.STATE, '当前订单不能修改组队码')
      o.teamCode = requiredText(teamCode, '组队码')
      const by = me || { id: userId, name: '买家' }
      addEvent(o, now(), '更新组队码', { by, kind: 'teamCode', hide: true })
    })
  }

  // ---------- 商家（管理员 / 客服）操作 ----------
  function reviewRefund(orderId, approve, reason = '', by = null) {
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.REFUNDING)
      const t = now()
      if (approve) {
        transition(o, S.REFUNDED)
        o.refundedAt = t
        o.refundFrom = null
        clearSecrets(o)
        addEvent(o, t, o.offlineService ? '客服已同意售后，款项由客服线下处理' : '商家同意退款，款项原路退回', { by })
        addSales(data.goods, o.goods.id, -o.quantity)
        return
      }
      const r = trimStr(reason)
      if (!r) fail(ERR.BAD_REQUEST, '请填写拒绝原因，买家能看到')
      if (textLen(r) > 50) fail(ERR.BAD_REQUEST, '拒绝原因最多 50 个字')
      restoreAfterRefund(o, t, data.staff)
      o.refundRejectReason = r
      o.refundRejectedAt = t
      addEvent(o, t, `${o.offlineService ? '客服拒绝售后' : '商家拒绝退款'}：${r}`, { by })
    })
  }

  function adminRefund(orderId, reason = '', by = null) {
    return mutate(orderId, null, (o, data) => {
      if (o.offlineService) fail(ERR.STATE, '线下服务不支持直接退款，请按售后申请处理')
      expectStatus(o, S.DELIVERING, S.COMPLETED, ...SERVICE_STATUSES)
      if (textLen(reason) > 50) fail(ERR.BAD_REQUEST, '退款原因最多 50 个字')
      const t = now()
      transition(o, S.REFUNDED)
      o.refundedAt = t
      o.refundRequestedAt = o.refundRequestedAt || t
      o.refundReason = trimStr(reason) || '商家主动退款'
      clearSecrets(o)
      addEvent(o, t, `商家退款：${o.refundReason}`, { by })
      addSales(data.goods, o.goods.id, -o.quantity)
    })
  }

  function adminCancel(orderId, reason = '', by = null) {
    if (textLen(reason) > 50) fail(ERR.BAD_REQUEST, '取消原因最多 50 个字')
    return cancel(null, orderId, trimStr(reason) || '商家取消订单', by)
  }

  /**
   * 后台发货。fromStock = true：卡密商品直接从库存取（卡密不够转人工的订单补货后用）；
   * 否则用 groups 里手填的内容：[{ fields: [{ label, value }] }]，最多和购买数量一样多份。
   */
  function adminDeliver(orderId, { groups, fromStock } = {}, by = null) {
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.DELIVERING)
      const t = now()
      if (fromStock) {
        if (o.goods.deliverMode !== 'card') fail(ERR.BAD_REQUEST, '只有卡密商品能从库存发货')
        const goods = data.goods.find((g) => g.id === o.goods.id)
        if (!deliverOrder(o, goods, data.cards)) fail(ERR.STATE, '可售卡密不够，请先导入卡密')
      } else {
        const list = Array.isArray(groups) ? groups : []
        if (!list.length) fail(ERR.BAD_REQUEST, '请填写交付内容')
        if (list.length > o.quantity) fail(ERR.BAD_REQUEST, `最多填 ${o.quantity} 份（和购买数量一样）`)
        o.deliverables = list.map((g, i) => {
          const fields = (Array.isArray(g?.fields) ? g.fields : [])
            .map((f) => ({ label: trimStr(f?.label), value: trimStr(f?.value) }))
            .filter((f) => f.label || f.value)
          if (!fields.length) fail(ERR.BAD_REQUEST, `第 ${i + 1} 份没有填写内容`)
          if (fields.length > 6) fail(ERR.BAD_REQUEST, '每份最多 6 项')
          for (const f of fields) {
            if (!f.label || !f.value) fail(ERR.BAD_REQUEST, '每一项的名称和内容都要填写')
            if (textLen(f.label) > 8) fail(ERR.BAD_REQUEST, '名称最多 8 个字')
            if (textLen(f.value) > 500) fail(ERR.BAD_REQUEST, '内容最多 500 个字')
          }
          return { title: groupTitle(i, list.length), fields }
        })
        o.deliveredAt = t
      }
      transition(o, S.COMPLETED)
      clearSecrets(o)
      addEvent(o, t, '商家已发货', { by })
    })
  }

  function adminRemark(orderId, remark = '') {
    if (textLen(remark) > 200) fail(ERR.BAD_REQUEST, '备注最多 200 个字')
    return mutate(orderId, null, (o) => {
      o.adminRemark = trimStr(remark)
    })
  }

  // ---------- 陪玩服务：客服 ----------
  function teamActive(o, staff) {
    const ids = assignedBoosterIds(o)
    return ids.length > 0 && ids.every((id) => staff.some((s) => s.id === id && s.role === 'booster' &&
      s.status === 'active' && (!ctx.real || s.passwordHash)))
  }

  function findActiveBooster(staff, boosterId) {
    const b = staff.find((s) => s.id === boosterId && s.role === 'booster')
    if (!b) fail(ERR.NOT_FOUND, '打手不存在')
    if (ctx.real && !b.passwordHash) fail(ERR.STATE, '打手尚未开通登录，不能派单')
    if (b.status !== 'active') fail(ERR.STATE, `${b.name} 的账号已停用，不能派单`)
    return b
  }

  const teamNames = (o, staff) => assignedBoosterIds(o).map((id) => staff.find((s) => s.id === id)?.name || '打手').join('、')

  /** 单子退回待派单（拒单、退单、撤回、打手停用） */
  function backToQueue(o, t) {
    // 退回待派单开启新一轮报名，旧意向报名不替打手自动续报。
    delete o.hallEntries
    // 客服保留完整历史，新一轮打手只能看本轮报单。
    o.reportOffset = o.reports?.length || 0
    o.boosterId = ''
    o.boosterIds = []
    o.acceptedBoosterIds = []
    o.acceptedAt = null
    o.startedAt = null
    o.dispatchedAt = null
    transition(o, S.DISPATCHING)
    o.stateAt = t
  }

  function checkAssignment(o, expected) {
    const current = assignedBoosterIds(o)
    if (!expected || expected.status !== o.status || expected.stateAt !== o.stateAt ||
      !Array.isArray(expected.ids) || expected.ids.length !== current.length ||
      current.some((id, i) => id !== expected.ids[i])) {
      fail(ERR.STATE, '派单信息已变化，请重新核对人选')
    }
  }

  /** 派单；订单在待接单时再派一次就是改派（换打手） */
  function dispatch(orderId, me, input = {}) {
    const ids = readDispatchIds(input)
    const n = trimStr(input.note)
    if (textLen(n) > 200) fail(ERR.BAD_REQUEST, '派单备注最多 200 个字')
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.DISPATCHING, S.ASSIGNED)
      const current = assignedBoosterIds(o)
      if (input.expectedAssignment) checkAssignment(o, input.expectedAssignment)
      const names = ids.map((id) => findActiveBooster(data.staff, id).name).join('、')
      const t = now()
      const again = o.status === S.ASSIGNED
      if (again && ids.length === current.length && ids.every((id) => current.includes(id))) {
        fail(ERR.STATE, `已经派给 ${names} 了`)
      }
      const prev = again ? teamNames(o, data.staff) : ''
      // 改派后组合和分成可能改变，所有成员重新接单。
      Object.assign(o, {
        boosterId: ids[0], boosterIds: ids, acceptedBoosterIds: [], acceptedAt: null, startedAt: null,
        csId: me.id, dispatchNote: n, dispatchedAt: t, stateAt: t,
      })
      if (again) addEvent(o, t, `改派：${prev} → ${names}`, { by: me, kind: 'redispatch', hide: true })
      else {
        transition(o, S.ASSIGNED)
        addEvent(o, t, `派单给打手 ${names}`, { by: me, kind: 'dispatch', buyer: '客服已为你安排打手' })
      }
    })
  }

  /** 所有人接单后由客服开始服务。撤回重派只更新本轮开始时间。 */
  function start(orderId, me, { expectedAssignment } = {}) {
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.AWAITING_START)
      checkAssignment(o, expectedAssignment)
      const ids = assignedBoosterIds(o)
      const accepted = acceptedBoosterIds(o)
      if (o.acceptedAt == null || !teamActive(o, data.staff) ||
        accepted.length !== ids.length || !ids.every((id) => accepted.includes(id))) {
        fail(ERR.STATE, '请确认本单打手均已接单且账号可用')
      }
      const t = now()
      transition(o, S.SERVING)
      o.startedAt = t
      o.stateAt = t
      if (o.offlineService && o.firstStartedAt == null) {
        o.firstStartedAt = t
        addSales(data.goods, o.goods.id, o.quantity)
      }
      addEvent(o, t, '开始服务', { by: me, kind: 'start', buyer: '客服已确认开始服务' })
    })
  }

  /** 开工前可直接撤回，进行中要写原因。 */
  function withdraw(orderId, me, reason) {
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.ASSIGNED, S.AWAITING_START, S.SERVING)
      const r = readReason(reason, '撤回原因', o.status === S.SERVING)
      const t = now()
      const name = teamNames(o, data.staff)
      backToQueue(o, t)
      addEvent(o, t, `撤回打手 ${name}${r ? `：${r}` : ''}`, { by: me, kind: 'withdraw', buyer: '正在为你重新安排打手' })
    })
  }

  function confirm(orderId, me) {
    return mutate(orderId, null, (o) => {
      expectStatus(o, S.CONFIRMING)
      const t = now()
      transition(o, S.COMPLETED)
      o.deliveredAt = t
      o.stateAt = t
      clearSecrets(o)
      addEvent(o, t, '确认完成', { by: me, kind: 'confirm', buyer: REPORT_BUYER_TEXT.confirm })
    })
  }

  function rejectReport(orderId, me, reason) {
    const r = readReason(reason, '驳回原因')
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.CONFIRMING)
      const t = now()
      const last = o.reports[o.reports.length - 1]
      if (last) Object.assign(last, { rejectedAt: t, rejectReason: r })
      transition(o, S.SERVING)
      // 待确认期间可停用打手。驳回后原组合无法继续服务时，释放另一人的接单名额。
      if (!teamActive(o, data.staff)) {
        backToQueue(o, t)
        addEvent(o, t, `驳回报单：${r}。原打手已停用，退回待派单`, { by: me, kind: 'reject', buyer: REPORT_BUYER_TEXT.reassign })
        return
      }
      o.stateAt = t
      addEvent(o, t, `驳回报单：${r}`, { by: me, kind: 'reject', buyer: REPORT_BUYER_TEXT.reject })
    })
  }

  /** 管理员改这单的订单类型和分成比例（ratio 不填就用类型的默认比例） */
  function setSplit(orderId, me, { orderType, ratio } = {}) {
    const type = ctx.settings().orderTypes.find((x) => x.id === orderType)
    if (!type) fail(ERR.BAD_REQUEST, '订单类型不存在')
    const r = ratio === undefined || ratio === null || ratio === '' ? type.ratio : toInt(ratio)
    if (!inRange(r, 0, 100)) fail(ERR.BAD_REQUEST, '分成比例需在 0 ~ 100 之间')
    return mutate(orderId, null, (o) => {
      if (o.goods.deliverMode !== 'service') fail(ERR.STATE, '只有陪玩服务的订单有分成')
      expectStatus(o, ...SERVICE_STATUSES, S.COMPLETED, S.REFUNDING)
      if (o.orderType === type.id && o.ratio === r) return
      const before = `${o.orderTypeName} · ${o.ratio}%`
      Object.assign(o, { orderType: type.id, orderTypeName: type.name, ratio: r })
      addEvent(o, now(), `分成：${before} → ${type.name} · ${r}%`, { by: me, kind: 'split', hide: true })
    })
  }

  /** 打手被停用：待接单、待开始、进行中的单退回待派单；待确认的留给管理员核对。 */
  function returnOrdersOf(boosterId, me) {
    const orders = ctx.load('orders')
    const t = now()
    let n = 0
    for (const o of orders) {
      if (!assignedBoosterIds(o).includes(boosterId) || ![S.ASSIGNED, S.AWAITING_START, S.SERVING].includes(o.status)) continue
      backToQueue(o, t)
      addEvent(o, t, '打手已停用，订单退回待派单', { by: me, kind: 'withdraw', buyer: '正在为你重新安排打手' })
      n += 1
    }
    if (n) ctx.save('orders', orders)
    return n
  }

  // ---------- 陪玩服务：打手（只能操作派给自己的单） ----------
  function mutateMine(orderId, me, fn) {
    return mutate(orderId, null, (o, data) => {
      if (!assignedBoosterIds(o).includes(me.id)) fail(ERR.NOT_FOUND, '订单不存在')
      fn(o, data)
    })
  }

  function accept(orderId, me) {
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.ASSIGNED)
      const accepted = acceptedBoosterIds(o)
      if (accepted.includes(me.id)) fail(ERR.STATE, '你已接单，正在等待搭档')
      o.acceptedBoosterIds = [...accepted, me.id]
      const t = now()
      if (o.acceptedBoosterIds.length < assignedBoosterIds(o).length) {
        addEvent(o, t, '已接单，等待搭档接单', { by: me, kind: 'accept', hide: true })
        return
      }
      transition(o, S.AWAITING_START)
      o.acceptedAt = t
      o.stateAt = t
      addEvent(o, t, '接单，等待客服开始服务', { by: me, kind: 'accept', buyer: '打手已接单，等待客服开始服务' })
    })
  }

  function decline(orderId, me, reason) {
    const r = readReason(reason, '拒单原因')
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.ASSIGNED)
      if (acceptedBoosterIds(o).includes(me.id)) fail(ERR.STATE, '你已接单，如需退出请退单')
      const t = now()
      backToQueue(o, t)
      addEvent(o, t, `拒单：${r}`, { by: me, kind: 'decline', buyer: '正在为你重新安排打手' })
    })
  }

  function giveUp(orderId, me, reason) {
    const r = readReason(reason, '退单原因')
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.ASSIGNED, S.AWAITING_START, S.SERVING)
      if (o.status === S.ASSIGNED && !acceptedBoosterIds(o).includes(me.id)) fail(ERR.STATE, '你尚未接单')
      const t = now()
      backToQueue(o, t)
      addEvent(o, t, `退单：${r}`, { by: me, kind: 'giveup', buyer: '正在为你重新安排打手' })
    })
  }

  function report(orderId, me, { text, images } = {}) {
    const txt = trimStr(text)
    if (!txt) fail(ERR.BAD_REQUEST, '请写完成说明')
    if (textLen(txt) > 300) fail(ERR.BAD_REQUEST, '完成说明最多 300 个字')
    const urls = readReportImages(images, ctx.real)
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.SERVING)
      const t = now()
      let imageIds = []
      if (urls.length) {
        const store = ctx.load('images')
        imageIds = urls.map((url) => {
          // 驳回后可复用本轮已交过的截图，不得引用其他订单或改派前的文件。
          if (ctx.real && isStoredImage(url)) {
            const image = store.find((m) => m.orderId === o.id && m.image.url === url)
            const reports = o.reports.slice(o.reportOffset || 0)
            if (!image || !reports.some((r) => r.imageIds.includes(image.id))) fail(ERR.BAD_REQUEST, '请选择本次服务的截图')
            return image.id
          }
          const id = `m${randStr(10, ALNUM)}`
          store.push({ id, orderId: o.id, image: { url }, createdAt: t })
          return id
        })
        ctx.save('images', store)
      }
      o.reports.push({ at: t, text: txt, imageIds, rejectedAt: null, rejectReason: '' })
      transition(o, S.CONFIRMING)
      o.stateAt = t
      const brief = Array.from(txt).length > 20 ? `${Array.from(txt).slice(0, 20).join('')}…` : txt
      addEvent(o, t, `报单：${brief}`, { by: me, kind: 'report', buyer: REPORT_BUYER_TEXT.report })
    })
  }

  return {
    settleExpired,
    deliverOrder,
    createOrder,
    updateTeamCode,
    pay,
    release,
    start,
    cancel,
    requestRefund,
    staffRequestRefund,
    cancelRefund,
    reviewRefund,
    adminRefund,
    adminCancel,
    adminDeliver,
    adminRemark,
    dispatch,
    withdraw,
    confirm,
    rejectReport,
    setSplit,
    returnOrdersOf,
    accept,
    decline,
    giveUp,
    report,
  }
}
