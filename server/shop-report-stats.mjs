import { ORDER_STATUS as S } from '../src/constants/order.js'
import { businessAt, isIncomeOrder, isSpendOrder } from '../src/mock/stats.js'

/** 按北京时间 [from, to) 汇总；传入同店的全量历史订单和 SQLite 连接。金额单位为分。 */
export function shopReportStats(orders, from, to, sql) {
  const inPeriod = (at) => Number.isFinite(at) && at >= from && at < to
  const buyers = new Set()
  const previous = new Set()
  const boosters = new Set()
  let gmv = 0, refundAmount = 0, paidOrders = 0, validOrders = 0, completed = 0
  let pendingReports = 0, pendingAftersales = 0, pendingDispatch = 0, pendingStart = 0
  let dispatched = 0, totalMs = 0, longestMs = 0

  for (const order of orders) {
    // 与经营概览 periodSummary 一致：成交时计毛额，后续退款按退款时间另记。
    const at = businessAt(order)
    if (inPeriod(at)) {
      gmv += order.amount
      paidOrders++
      if (isSpendOrder(order)) {
        validOrders++
        if (order.userId) buyers.add(order.userId)
      }
    } else if (Number.isFinite(at) && at < from && isSpendOrder(order) && order.userId) {
      previous.add(order.userId)
    }
    if (inPeriod(order.refundedAt)) refundAmount += order.amount
    if (inPeriod(order.deliveredAt) && isIncomeOrder(order)) completed++

    // 待办是生成时的全店快照，包含上期积压，查询历史日报也显示当前待办。
    if (order.status === S.CONFIRMING) pendingReports++
    if (order.status === S.REFUNDING) pendingAftersales++
    if (order.status === S.DISPATCHING) pendingDispatch++
    if (order.status === S.AWAITING_START) pendingStart++

    if (order.goods?.deliverMode !== 'service') continue
    const events = order.events || []
    for (const event of events) {
      if (event.kind === 'accept' && event.byId && inPeriod(event.at)) boosters.add(event.byId)
    }
    // dispatchedAt 会被改派覆盖，退单也会清空。每单只按首次派单事件归期。
    const first = events.find(e => e.kind === 'dispatch')?.at
    if (inPeriod(first) && Number.isFinite(order.createdAt) && first >= order.createdAt) {
      const ms = first - order.createdAt
      dispatched++
      totalMs += ms
      longestMs = Math.max(longestMs, ms)
    }
  }

  // 同一订单可多次发起、撤销、再发起。用完整申请历史而非订单中最后一次申请时间。
  const { aftersales } = sql.prepare(`SELECT count(DISTINCT order_id) AS aftersales FROM aftersales
    WHERE requested_at >= ? AND requested_at < ?`).get(from, to)
  let newCustomers = 0
  for (const id of buyers) if (!previous.has(id)) newCustomers++

  return {
    gmv, refundAmount, paidOrders, validOrders, completed, newCustomers, aftersales,
    activeBoosters: boosters.size,
    avgDispatchSeconds: dispatched ? Math.round(totalMs / dispatched / 1000) : null,
    maxDispatchSeconds: dispatched ? Math.round(longestMs / 1000) : null,
    pendingReports, pendingAftersales, pendingDispatch, pendingStart,
  }
}
