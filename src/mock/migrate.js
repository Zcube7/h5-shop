// 数据版本。没有 schema 时（第一次打开、重置后、或者是加后台之前的旧版本数据）写入初始演示数据；
// 旧版只存了 h5shop:orders 和 h5shop:profile，这里把它们并进新结构，原有订单和个人信息都保留。
import { ORDER_STATUS as S } from '../constants/order.js'
import { buildInitialData, CURRENT_USER_ID } from './demo.js'
import { addEvent, blankOrder } from './orders.js'

export const SCHEMA = 2

const MODE_BY_OLD_TYPE = { code: 'card', text: 'card', link: 'fixed' }

/** 旧版订单（schema 1）补上新字段 */
export function migrateOrder(o, goods) {
  const g = goods.find((x) => x.id === o.goods?.id)
  const order = blankOrder({
    ...o,
    userId: o.userId || CURRENT_USER_ID,
    goods: {
      ...o.goods,
      categoryId: o.goods?.categoryId || g?.categoryId || '',
      deliverMode: o.goods?.deliverMode || MODE_BY_OLD_TYPE[o.goods?.deliverType] || 'card',
    },
    events: [],
  })
  // 旧版退款是点了就退：申请时间 = 退款时间
  if (order.status === S.REFUNDED && !order.refundRequestedAt) order.refundRequestedAt = order.refundedAt
  addEvent(order, order.createdAt, '提交订单')
  if (order.paidAt) addEvent(order, order.paidAt, '支付成功')
  if (order.deliveredAt) addEvent(order, order.deliveredAt, '已自动发货')
  if (order.cancelledAt) addEvent(order, order.cancelledAt, order.cancelReason || '订单取消')
  if (order.refundedAt) addEvent(order, order.refundedAt, `退款：${order.refundReason || '用户申请退款'}`)
  return order
}

/** 每次请求开头调用；数据已是最新版本时什么都不做 */
export function ensureData(ctx) {
  const { db } = ctx
  if (db.load('schema', 0) >= SCHEMA) return

  const data = buildInitialData(ctx.now())

  const oldProfile = db.load('profile', null)
  if (oldProfile) {
    const me = data.users.find((u) => u.id === CURRENT_USER_ID)
    for (const k of ['nickname', 'avatarColor', 'phone', 'email', 'bio']) if (k in oldProfile) me[k] = oldProfile[k]
  }
  const oldOrders = db.load('orders', [])
  if (oldOrders.length) {
    data.orders = oldOrders.map((o) => migrateOrder(o, data.goods)).concat(data.orders)
    data.orders.sort((a, b) => b.createdAt - a.createdAt)
  }

  for (const [key, value] of Object.entries(data)) db.save(key, value)
  db.remove('profile')
  db.save('schema', SCHEMA)
}
