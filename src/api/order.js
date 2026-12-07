import { get, post } from './request'

/** 下单，返回待付款的订单（卡密商品此时已锁定库存） */
export const createOrder = ({ goodsId, quantity, remark }) => post('/orders/create', { goodsId, quantity, remark })

/** 支付。mock 模式下 = 模拟扣款成功 + 支付回调；返回已完成（含交付内容）或待发货（人工发货）的订单 */
export const payOrder = (orderId) => post('/orders/pay', { orderId })

export const cancelOrder = (orderId) => post('/orders/cancel', { orderId })

/** 申请退款：订单进「退款中」，等商家审核 */
export const refundOrder = (orderId, reason) => post('/orders/refund', { orderId, reason })

/** 撤销退款申请：订单回到申请前的状态 */
export const cancelRefund = (orderId) => post('/orders/refund-cancel', { orderId })

/**
 * 订单列表（分页），只有当前用户的订单。
 * status: all | pending | delivering | completed | aftersale（退款中 + 已退款）| refunding | refunded | cancelled
 */
export const listOrders = ({ status = 'all', page = 1, size = 10 } = {}, opts) =>
  get('/orders/list', { status, page, size }, opts)

/** 订单详情；canRefund = 现在能不能申请退款（服务端按状态和退款期限算好） */
export const getOrder = (id) => get('/orders/detail', { id })

/** 各状态订单数：{ all, pending, delivering, completed, refunding, refunded, cancelled, aftersale } */
export const getOrderCounts = () => get('/orders/counts', undefined, { silent: true })
