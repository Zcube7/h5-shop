// 订单规则：状态机、超时取消、卡密锁定 / 释放 / 售出、交付、退款审核、陪玩服务单的派单 / 接单 / 报单 / 确认。
// 换成真后端后，这些规则应由服务端实现，页面只认接口返回的结果。
import { ERR } from '../api/errors.js'
import { ORDER_STATUS as S, SERVICE_STATUSES } from '../constants/order.js'
import { ROLE_TEXT } from '../constants/staff.js'
import { ALNUM, DAY, DIGITS, fail, inRange, MINUTE, orderStamp, textLen, toInt, trimStr } from './util.js'

/** 默认付款时限；实际以设置里的 payTimeoutMin 为准 */
export const PAY_TIMEOUT_MS = 15 * MINUTE

// 允许的状态跳转（各操作还会先检查自己要求的起始状态，这张表是第二道保险）
export const TRANSITIONS = {
  [S.PENDING]: [S.COMPLETED, S.DELIVERING, S.DISPATCHING, S.CANCELLED],
  [S.DISPATCHING]: [S.ASSIGNED, S.REFUNDING, S.REFUNDED],
  [S.ASSIGNED]: [S.SERVING, S.DISPATCHING, S.REFUNDING, S.REFUNDED], // 接单 / 拒单或撤回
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
  [S.SERVING]: '打手正在服务中',
  [S.CONFIRMING]: '订单正在等待客服确认',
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
    deliveredAt: null, // 交付 / 完成时间（服务单 = 客服确认的时间）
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
    boosterId: '',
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

/** 买家现在能不能申请退款：待发货、服务中的四个状态随时可以；已完成要在完成后 N 天内 */
export function canRefund(order, settings, now) {
  if (!settings.refundEnabled) return false
  if (order.status === S.DELIVERING || SERVICE_STATUSES.includes(order.status)) return true
  if (order.status === S.COMPLETED) return now - (order.deliveredAt ?? order.paidAt) <= settings.refundDays * DAY
  return false
}

/** 订单结束（完成、退款、取消）时清掉「接单后可见」的账号密码 */
export function clearSecrets(order) {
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

/** 演示用的下单信息（商城还没做下单信息输入框时用） */
export function demoFormValues(defs, randStr) {
  const byLabel = {
    游戏区服: () => '微信区',
    游戏昵称: () => '演示玩家',
    当前段位: () => '钻石',
    游戏账号: () => randStr(9, DIGITS),
    游戏密码: () => randStr(10, ALNUM),
    'QQ / 微信': () => `微信 demo_${randStr(4, DIGITS)}`,
    '游戏 UID': () => randStr(9, DIGITS),
  }
  return (defs || []).map((f) => (byLabel[f.label] ? byLabel[f.label]() : f.required ? '演示' : ''))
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

// 报单截图：只收 JPEG / PNG / WebP 的 data URL
const MAX_REPORT_IMAGES = 6
const MAX_IMAGE_CHARS = 400_000

function readReportImages(list) {
  const arr = Array.isArray(list) ? list : []
  if (arr.length > MAX_REPORT_IMAGES) fail(ERR.BAD_REQUEST, `截图最多 ${MAX_REPORT_IMAGES} 张`)
  return arr.map((x) => {
    const url = String(x?.url ?? x ?? '')
    if (!/^data:image\/(jpeg|png|webp);base64,/.test(url)) fail(ERR.BAD_REQUEST, '截图只支持 JPG、PNG、WebP')
    if (url.length > MAX_IMAGE_CHARS) fail(ERR.BAD_REQUEST, '截图太大了，请换一张或压缩后再传')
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
    const expired = orders.filter((o) => o.status === S.PENDING && t >= o.expireAt)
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
    let to = o.refundFrom || S.COMPLETED
    if (to === S.ASSIGNED || to === S.SERVING) {
      const b = staff.find((s) => s.id === o.boosterId)
      if (!b || b.status !== 'active') {
        to = S.DISPATCHING
        o.boosterId = ''
        o.acceptedAt = null
        o.dispatchedAt = null
      }
    }
    transition(o, to)
    o.refundFrom = null
    if (SERVICE_STATUSES.includes(to)) o.stateAt = t
  }

  // ---------- 买家操作 ----------
  function createOrder(userId, { goodsId, quantity = 1, remark = '', form } = {}) {
    const user = ctx.load('users').find((u) => u.id === userId)
    if (!user) fail(ERR.NOT_FOUND, '用户不存在')
    if (user.status === 'disabled') fail(ERR.FORBIDDEN, '账号已被限制下单，请联系客服')

    const goodsList = ctx.load('goods')
    const g = goodsList.find((x) => x.id === goodsId && !x.deleted)
    if (!g) fail(ERR.NOT_FOUND, '商品不存在或已下架')
    if (g.status !== 'on') fail(ERR.STATE, '商品已下架')
    const service = g.deliver.mode === 'service'
    const min = service ? g.deliver.min || 1 : 1
    const qty = Number(quantity)
    if (!Number.isInteger(qty) || qty < min || qty > g.limit) fail(ERR.BAD_REQUEST, `购买数量需在 ${min} ~ ${g.limit} 之间`)
    if (textLen(remark) > 50) fail(ERR.BAD_REQUEST, '备注最多 50 个字')
    // 商城下单页还没做下单信息的输入框：没传时用演示值填上（演示版）
    const formValues = readOrderForm(g.deliver.form, form === undefined ? demoFormValues(g.deliver.form, randStr) : form)

    const orders = ctx.load('orders')
    const t = now()
    const order = blankOrder({
      id: newOrderId(orders),
      userId,
      goods: goodsSnapshot(g),
      quantity: qty,
      amount: g.price * qty,
      remark: trimStr(remark),
      form: formValues,
      createdAt: t,
      expireAt: t + ctx.settings().payTimeoutMin * MINUTE,
    })
    if (service) {
      const type = pickOrderType(ctx.settings().orderTypes, g.deliver.orderType)
      Object.assign(order, { orderType: type.id, orderTypeName: type.name, ratio: type.ratio })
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
    addEvent(order, t, '提交订单')
    orders.unshift(order)
    ctx.save('orders', orders)
    if (cards) ctx.save('cards', cards)
    return order
  }

  // 模拟「支付渠道扣款成功 + 支付回调」：校验 → 交付 → 已完成 / 待发货 / 待派单
  function pay(userId, orderId) {
    return mutate(orderId, userId, (o, data) => {
      expectStatus(o, S.PENDING)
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
    })
  }

  function cancel(userId, orderId, reason = '用户主动取消', by = null) {
    return mutate(orderId, userId, (o, data) => {
      expectStatus(o, S.PENDING)
      transition(o, S.CANCELLED)
      o.cancelledAt = now()
      o.cancelReason = reason
      addEvent(o, o.cancelledAt, reason, { by })
      clearSecrets(o)
      releaseCards(data.cards, o)
    })
  }

  function requestRefund(userId, orderId, reason = '') {
    const s = ctx.settings()
    return mutate(orderId, userId, (o) => {
      expectStatus(o, S.DELIVERING, S.COMPLETED, ...SERVICE_STATUSES)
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
      addEvent(o, t, `申请退款：${o.refundReason}`)
    })
  }

  function cancelRefund(userId, orderId) {
    return mutate(orderId, userId, (o, data) => {
      expectStatus(o, S.REFUNDING)
      const t = now()
      restoreAfterRefund(o, t, data.staff)
      addEvent(o, t, '买家撤销退款申请')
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
        addEvent(o, t, '商家同意退款，款项原路退回', { by })
        addSales(data.goods, o.goods.id, -o.quantity)
        return
      }
      const r = trimStr(reason)
      if (!r) fail(ERR.BAD_REQUEST, '请填写拒绝原因，买家能看到')
      if (textLen(r) > 50) fail(ERR.BAD_REQUEST, '拒绝原因最多 50 个字')
      restoreAfterRefund(o, t, data.staff)
      o.refundRejectReason = r
      o.refundRejectedAt = t
      addEvent(o, t, `商家拒绝退款：${r}`, { by })
    })
  }

  function adminRefund(orderId, reason = '', by = null) {
    return mutate(orderId, null, (o, data) => {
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
  function findActiveBooster(boosterId) {
    const b = ctx.load('staff').find((s) => s.id === boosterId && s.role === 'booster')
    if (!b) fail(ERR.NOT_FOUND, '打手不存在')
    if (b.status !== 'active') fail(ERR.STATE, `${b.name} 的账号已停用，不能派单`)
    return b
  }

  const nameOf = (staff, id) => staff.find((s) => s.id === id)?.name || '打手'

  /** 单子退回待派单（拒单、退单、撤回、打手停用） */
  function backToQueue(o, t) {
    o.boosterId = ''
    o.acceptedAt = null
    o.dispatchedAt = null
    transition(o, S.DISPATCHING)
    o.stateAt = t
  }

  /** 派单；订单在待接单时再派一次就是改派（换打手） */
  function dispatch(orderId, me, { boosterId, note } = {}) {
    const b = findActiveBooster(boosterId)
    const n = trimStr(note)
    if (textLen(n) > 200) fail(ERR.BAD_REQUEST, '派单备注最多 200 个字')
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.DISPATCHING, S.ASSIGNED)
      const t = now()
      const again = o.status === S.ASSIGNED
      if (again && o.boosterId === b.id) fail(ERR.STATE, `已经派给 ${b.name} 了`)
      const prev = again ? nameOf(data.staff, o.boosterId) : ''
      Object.assign(o, { boosterId: b.id, csId: me.id, dispatchNote: n, dispatchedAt: t, stateAt: t })
      if (again) addEvent(o, t, `改派：${prev} → ${b.name}`, { by: me, kind: 'redispatch', hide: true })
      else {
        transition(o, S.ASSIGNED)
        addEvent(o, t, `派单给打手 ${b.name}`, { by: me, kind: 'dispatch', buyer: '客服已为你安排打手' })
      }
    })
  }

  /** 撤回：待接单随时可以；进行中要写原因 */
  function withdraw(orderId, me, reason) {
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.ASSIGNED, S.SERVING)
      const r = readReason(reason, '撤回原因', o.status === S.SERVING)
      const t = now()
      const name = nameOf(data.staff, o.boosterId)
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
      addEvent(o, t, '确认完成', { by: me, kind: 'confirm', buyer: '订单已完成' })
    })
  }

  function rejectReport(orderId, me, reason) {
    const r = readReason(reason, '驳回原因')
    return mutate(orderId, null, (o) => {
      expectStatus(o, S.CONFIRMING)
      const t = now()
      const last = o.reports[o.reports.length - 1]
      if (last) Object.assign(last, { rejectedAt: t, rejectReason: r })
      transition(o, S.SERVING)
      o.stateAt = t
      addEvent(o, t, `驳回报单：${r}`, { by: me, kind: 'reject', buyer: '客服核对后，打手继续服务' })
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

  /** 打手被停用：他待接单、进行中的单退回待派单（待确认的留给客服确认）。返回退回了几单 */
  function returnOrdersOf(boosterId, me) {
    const orders = ctx.load('orders')
    const t = now()
    let n = 0
    for (const o of orders) {
      if (o.boosterId !== boosterId || (o.status !== S.ASSIGNED && o.status !== S.SERVING)) continue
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
      if (o.boosterId !== me.id) fail(ERR.NOT_FOUND, '订单不存在')
      fn(o, data)
    })
  }

  function accept(orderId, me) {
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.ASSIGNED)
      const t = now()
      transition(o, S.SERVING)
      o.acceptedAt = t
      o.stateAt = t
      addEvent(o, t, '接单', { by: me, kind: 'accept', buyer: '打手已接单，开始服务' })
    })
  }

  function decline(orderId, me, reason) {
    const r = readReason(reason, '拒单原因')
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.ASSIGNED)
      const t = now()
      backToQueue(o, t)
      addEvent(o, t, `拒单：${r}`, { by: me, kind: 'decline', buyer: '正在为你重新安排打手' })
    })
  }

  function giveUp(orderId, me, reason) {
    const r = readReason(reason, '退单原因')
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.SERVING)
      const t = now()
      backToQueue(o, t)
      addEvent(o, t, `退单：${r}`, { by: me, kind: 'giveup', buyer: '正在为你重新安排打手' })
    })
  }

  function report(orderId, me, { text, images } = {}) {
    const txt = trimStr(text)
    if (!txt) fail(ERR.BAD_REQUEST, '请写完成说明')
    if (textLen(txt) > 300) fail(ERR.BAD_REQUEST, '完成说明最多 300 个字')
    const urls = readReportImages(images)
    return mutateMine(orderId, me, (o) => {
      expectStatus(o, S.SERVING)
      const t = now()
      let imageIds = []
      if (urls.length) {
        const store = ctx.load('images')
        imageIds = urls.map((url) => {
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
      addEvent(o, t, `报单：${brief}`, { by: me, kind: 'report', buyer: '服务已完成，等待客服核对' })
    })
  }

  return {
    settleExpired,
    deliverOrder,
    createOrder,
    pay,
    cancel,
    requestRefund,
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
