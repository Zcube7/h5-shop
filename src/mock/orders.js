// 订单规则：状态机、超时取消、卡密锁定 / 释放 / 售出、交付、退款审核。
// 换成真后端后，这些规则应由服务端实现，页面只认接口返回的结果。
import { ERR } from '../api/errors.js'
import { ORDER_STATUS as S } from '../constants/order.js'
import { DAY, DIGITS, fail, MINUTE, orderStamp, textLen, trimStr } from './util.js'

/** 默认付款时限；实际以设置里的 payTimeoutMin 为准 */
export const PAY_TIMEOUT_MS = 15 * MINUTE

// 允许的状态跳转（各操作还会先检查自己要求的起始状态，这张表是第二道保险）
export const TRANSITIONS = {
  [S.PENDING]: [S.COMPLETED, S.DELIVERING, S.CANCELLED],
  [S.DELIVERING]: [S.COMPLETED, S.REFUNDING, S.REFUNDED],
  [S.COMPLETED]: [S.REFUNDING, S.REFUNDED],
  [S.REFUNDING]: [S.REFUNDED, S.COMPLETED, S.DELIVERING], // 同意 → 已退款；拒绝 / 撤销 → 回到申请前
  [S.CANCELLED]: [],
  [S.REFUNDED]: [],
}

const STATE_MSG = {
  [S.PENDING]: '订单尚未支付',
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

export function addEvent(order, at, text) {
  if (!Array.isArray(order.events)) order.events = []
  order.events.push({ at, text })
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
    createdAt: 0,
    expireAt: 0,
    paidAt: null,
    deliveredAt: null,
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
    events: [],
    ...fields,
  }
}

/** 下单时的商品快照：之后商品改价、改名、删除都不影响这笔订单 */
export function goodsSnapshot(g) {
  return { id: g.id, title: g.title, image: g.image, price: g.price, categoryId: g.categoryId, deliverMode: g.deliver.mode }
}

/** 买家现在能不能申请退款：待发货随时可以；已完成要在付款后 N 天内 */
export function canRefund(order, settings, now) {
  if (!settings.refundEnabled) return false
  if (order.status === S.DELIVERING) return true
  if (order.status === S.COMPLETED) return now - order.paidAt <= settings.refundDays * DAY
  return false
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
    if (!goods || mode === 'manual') return false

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
    const data = { orders: ctx.load('orders'), cards: null, goods: null }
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

  // ---------- 买家操作 ----------
  function createOrder(userId, { goodsId, quantity = 1, remark = '' } = {}) {
    const user = ctx.load('users').find((u) => u.id === userId)
    if (!user) fail(ERR.NOT_FOUND, '用户不存在')
    if (user.status === 'disabled') fail(ERR.FORBIDDEN, '账号已被限制下单，请联系客服')

    const goodsList = ctx.load('goods')
    const g = goodsList.find((x) => x.id === goodsId && !x.deleted)
    if (!g) fail(ERR.NOT_FOUND, '商品不存在或已下架')
    if (g.status !== 'on') fail(ERR.STATE, '商品已下架')
    const qty = Number(quantity)
    if (!Number.isInteger(qty) || qty < 1 || qty > g.limit) fail(ERR.BAD_REQUEST, `购买数量需在 1 ~ ${g.limit} 之间`)
    if (textLen(remark) > 50) fail(ERR.BAD_REQUEST, '备注最多 50 个字')

    const orders = ctx.load('orders')
    const t = now()
    const order = blankOrder({
      id: newOrderId(orders),
      userId,
      goods: goodsSnapshot(g),
      quantity: qty,
      amount: g.price * qty,
      remark: trimStr(remark),
      createdAt: t,
      expireAt: t + ctx.settings().payTimeoutMin * MINUTE,
    })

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

  // 模拟「支付渠道扣款成功 + 支付回调」：校验 → 交付 → 已完成 / 待发货
  function pay(userId, orderId) {
    return mutate(orderId, userId, (o, data) => {
      expectStatus(o, S.PENDING)
      const t = now()
      o.paidAt = t
      addEvent(o, t, '支付成功')
      const goods = data.goods.find((g) => g.id === o.goods.id)
      if (deliverOrder(o, goods, data.cards)) {
        transition(o, S.COMPLETED)
        addEvent(o, t, '已自动发货')
      } else {
        transition(o, S.DELIVERING)
        addEvent(o, t, o.goods.deliverMode === 'manual' ? '等待商家发货' : '卡密不足，转人工发货')
      }
      addSales(data.goods, o.goods.id, o.quantity)
    })
  }

  function cancel(userId, orderId, reason = '用户主动取消') {
    return mutate(orderId, userId, (o, data) => {
      expectStatus(o, S.PENDING)
      transition(o, S.CANCELLED)
      o.cancelledAt = now()
      o.cancelReason = reason
      addEvent(o, o.cancelledAt, reason)
      releaseCards(data.cards, o)
    })
  }

  function requestRefund(userId, orderId, reason = '') {
    const s = ctx.settings()
    return mutate(orderId, userId, (o) => {
      expectStatus(o, S.DELIVERING, S.COMPLETED)
      if (!s.refundEnabled) fail(ERR.STATE, '本店暂不支持申请退款，请联系客服')
      const t = now()
      if (!canRefund(o, s, t)) fail(ERR.STATE, `已超过退款期限（付款后 ${s.refundDays} 天内可申请）`)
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
    return mutate(orderId, userId, (o) => {
      expectStatus(o, S.REFUNDING)
      transition(o, o.refundFrom || S.COMPLETED)
      o.refundFrom = null
      addEvent(o, now(), '买家撤销退款申请')
    })
  }

  // ---------- 商家操作 ----------
  function reviewRefund(orderId, approve, reason = '') {
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.REFUNDING)
      const t = now()
      if (approve) {
        transition(o, S.REFUNDED)
        o.refundedAt = t
        o.refundFrom = null
        addEvent(o, t, '商家同意退款，款项原路退回')
        addSales(data.goods, o.goods.id, -o.quantity)
        return
      }
      const r = trimStr(reason)
      if (!r) fail(ERR.BAD_REQUEST, '请填写拒绝原因，买家能看到')
      if (textLen(r) > 50) fail(ERR.BAD_REQUEST, '拒绝原因最多 50 个字')
      transition(o, o.refundFrom || S.COMPLETED)
      o.refundFrom = null
      o.refundRejectReason = r
      o.refundRejectedAt = t
      addEvent(o, t, `商家拒绝退款：${r}`)
    })
  }

  function adminRefund(orderId, reason = '') {
    return mutate(orderId, null, (o, data) => {
      expectStatus(o, S.DELIVERING, S.COMPLETED)
      if (textLen(reason) > 50) fail(ERR.BAD_REQUEST, '退款原因最多 50 个字')
      const t = now()
      transition(o, S.REFUNDED)
      o.refundedAt = t
      o.refundRequestedAt = o.refundRequestedAt || t
      o.refundReason = trimStr(reason) || '商家主动退款'
      addEvent(o, t, `商家退款：${o.refundReason}`)
      addSales(data.goods, o.goods.id, -o.quantity)
    })
  }

  function adminCancel(orderId, reason = '') {
    if (textLen(reason) > 50) fail(ERR.BAD_REQUEST, '取消原因最多 50 个字')
    return cancel(null, orderId, trimStr(reason) || '商家取消订单')
  }

  /**
   * 后台发货。fromStock = true：卡密商品直接从库存取（卡密不够转人工的订单补货后用）；
   * 否则用 groups 里手填的内容：[{ fields: [{ label, value }] }]，最多和购买数量一样多份。
   */
  function adminDeliver(orderId, { groups, fromStock } = {}) {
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
      addEvent(o, t, '商家已发货')
    })
  }

  function adminRemark(orderId, remark = '') {
    if (textLen(remark) > 200) fail(ERR.BAD_REQUEST, '备注最多 200 个字')
    return mutate(orderId, null, (o) => {
      o.adminRemark = trimStr(remark)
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
  }
}
