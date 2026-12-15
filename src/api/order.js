import { get, post } from './request'

/** form 与商品的下单字段一一对应，选填项留空也要保留位置。 */
export const createOrder = ({
  goodsId, quantity, remark, form = [], optionId, preferredBoosterIds, preferredBoosterId, expectedAmount, deferPayment,
  contactType, contact, gameId, teamCode,
}, opts) => post('/orders/create', {
  goodsId, quantity, remark, form, optionId, preferredBoosterIds, preferredBoosterId, expectedAmount, deferPayment,
  ...(contactType && { contactType, contact, gameId, teamCode }),
}, opts)

export const updateTeamCode = (orderId, teamCode, version) =>
  post('/orders/team-code', { orderId, teamCode, version })

/** 仅普通虚拟商品使用模拟收银台，陪玩服务直接提交给客服派单。 */
export const payOrder = (orderId) => post('/orders/pay', { orderId })

export const cancelOrder = (orderId) => post('/orders/cancel', { orderId })

/** 申请退款：订单进「退款中」，等商家审核 */
export const refundOrder = (orderId, reason) => post('/orders/refund', { orderId, reason })

/** 撤销退款申请：订单回到申请前的状态 */
export const cancelRefund = (orderId) => post('/orders/refund-cancel', { orderId })

/**
 * 订单列表（分页），只有当前用户的订单。
 * status: all | pending | ongoing（含待发货及服务单）| completed | aftersale（退款中 + 已退款）
 */
export const listOrders = ({ status = 'all', page = 1, size = 10 } = {}, opts) =>
  get('/orders/list', { status, page, size }, opts)

/** 订单详情；canRefund = 现在能不能申请退款（服务端按状态和退款期限算好） */
export const getOrder = (id, opts) => get('/orders/detail', { id }, opts)

/** 单个状态及 ongoing、aftersale 等汇总页签的订单数 */
export const getOrderCounts = () => get('/orders/counts', undefined, { silent: true })
