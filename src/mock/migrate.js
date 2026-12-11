// 数据版本：
//   没有 schema = 第一次打开、重置后，或者是加后台之前的旧版本（只存了 h5shop:orders 和 h5shop:profile）；
//   2 = 加了后台、还没有陪玩服务；3 = 现在（员工、陪玩服务单、报单截图）。
// 旧版本升上来时，演示买家 10001 的资料和订单都保留；商品目录、其他演示用户和他们的订单换成新的。
import { ORDER_STATUS as S } from '../constants/order.js'
import { buildInitialData, CURRENT_USER_ID } from './demo.js'
import { addEvent, blankOrder } from './orders.js'

export const SCHEMA = 3

const MODE_BY_OLD_TYPE = { code: 'card', text: 'card', link: 'fixed' }

/** 旧版订单（没有 schema 的版本）补上新字段 */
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

/** 还没付款、商品已经不在新目录里的订单：自动取消（付不了款了） */
function cancelOrphans(orders, goods, t) {
  const ids = new Set(goods.map((g) => g.id))
  for (const o of orders) {
    if (o.status !== S.PENDING || ids.has(o.goods?.id)) continue
    Object.assign(o, { status: S.CANCELLED, cancelledAt: t, cancelReason: '商品已下架，订单自动取消' })
    addEvent(o, t, o.cancelReason)
  }
}

/** 留下的旧订单 + 新的演示订单（编号撞了以旧的为准），按下单时间倒序 */
function mergeOrders(kept, fresh) {
  const ids = new Set(kept.map((o) => o.id))
  return kept.concat(fresh.filter((o) => !ids.has(o.id))).sort((a, b) => b.createdAt - a.createdAt)
}

const validOrderTypes = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && x.id && x.name && Number.isFinite(x.ratio))

/** 没有 schema → 最新：旧版的个人信息并进用户 10001，旧订单补上新字段 */
function fromV1(db, data, t) {
  const oldProfile = db.load('profile', null)
  if (oldProfile) {
    const me = data.users.find((u) => u.id === CURRENT_USER_ID)
    for (const k of ['nickname', 'avatarColor', 'phone', 'email', 'bio']) if (k in oldProfile) me[k] = oldProfile[k]
  }
  const oldOrders = db.load('orders', []).map((o) => migrateOrder(o, data.goods))
  if (!oldOrders.length) return
  cancelOrphans(oldOrders, data.goods, t)
  data.orders = mergeOrders(oldOrders, data.orders)
}

/** 2 → 3：店铺设置保留（补上新设置项），10001 的资料和全部订单保留，其余换成新的 */
function fromV2(db, data, t) {
  const oldSettings = db.load('settings', {})
  const fresh = data.settings
  data.settings = { ...fresh, ...oldSettings }
  if (!validOrderTypes(data.settings.orderTypes)) data.settings.orderTypes = fresh.orderTypes

  const oldMe = db.load('users', []).find((u) => u.id === CURRENT_USER_ID)
  if (oldMe) data.users = data.users.map((u) => (u.id === CURRENT_USER_ID ? { ...u, ...oldMe } : u))

  const mine = db
    .load('orders', [])
    .filter((o) => o.userId === CURRENT_USER_ID)
    .map((o) => blankOrder(o))
  cancelOrphans(mine, data.goods, t)
  data.orders = mergeOrders(mine, data.orders)
}

/** 每次请求开头调用；数据已是最新版本时什么都不做 */
export function ensureData(ctx) {
  const { db } = ctx
  const version = db.load('schema', 0)
  if (version >= SCHEMA) return

  const t = ctx.now()
  const data = (ctx.buildData || buildInitialData)(t)
  if (version >= 2) fromV2(db, data, t)
  else fromV1(db, data, t)

  for (const [key, value] of Object.entries(data)) db.save(key, value)
  db.remove('profile')
  db.remove('adminSessions') // 旧的登录没有员工编号，要重新登录
  db.save('schema', SCHEMA)
}
