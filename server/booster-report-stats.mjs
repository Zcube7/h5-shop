// 个人战报复用后台「已完成」及双人分成口径。所有时间由调用方按北京时间划定 [from, to)。
import { assignedBoosterIds } from '../src/mock/dispatch.js'
import { boosterSplit, isIncomeOrder } from '../src/mock/stats.js'

export const EMPTY_BOOSTER_REPORT = Object.freeze({
  completed: 0, income: 0, teamOrders: 0, customers: 0, returningCustomers: 0,
  accepted: 0, declined: 0, giveUps: 0, avgAcceptSeconds: null,
  applications: 0, wins: 0,
})

// 大厅当前快照在退单后会清空。改查历史表，每次报名（组队时每人一行）只看有效期内
// 首次派单的结果，在派单当天计入。改派不重算；未派、派单前撤回和直接指派均不进分母。
function hallDecisions(sql, from, to) {
  return sql.prepare(`
    WITH first_pick AS (
      SELECT h.order_id, h.staff_id, MIN(a.round) AS first_round
      FROM hall_applications h JOIN order_assignments a ON a.order_id = h.order_id
      WHERE a.dispatched_at >= h.applied_at AND a.dispatched_at < ?
        -- group_id 由订单号、报名版本号、发起人组成。同一毫秒退回再报名不能算上一轮的派单。
        AND a.round > CAST(substr(h.group_id, length(h.order_id)+2) AS INTEGER)
        AND (h.withdrawn_at IS NULL OR a.dispatched_at < h.withdrawn_at)
      GROUP BY h.id
      HAVING MIN(a.dispatched_at) >= ?
    )
    SELECT p.staff_id, COUNT(*) AS applications, COUNT(w.id) AS wins
    FROM first_pick p LEFT JOIN order_assignments w
      ON w.order_id = p.order_id AND w.round = p.first_round AND w.staff_id = p.staff_id
    GROUP BY p.staff_id
  `).all(to, from)
}

/** orders 需包含历史订单；sql 来自同一个店铺，用于追溯报名。返回 Map<员工 ID, 数值统计>。 */
export function boosterReportStats(orders, from, to, sql) {
  const rows = new Map()
  function get(id) {
    if (!rows.has(id)) rows.set(id, {
      stats: { ...EMPTY_BOOSTER_REPORT },
      buyers: new Set(), repeat: new Set(), timed: 0, acceptMs: 0,
    })
    return rows.get(id)
  }
  const inPeriod = (at) => Number.isFinite(at) && at >= from && at < to

  for (const order of orders) {
    if (order.goods?.deliverMode !== 'service') continue

    // 处理记录按写入顺序排列。双人单 acceptedAt 是全员接齐时间，不能替代本人点击时间。
    let dispatchedAt = null
    for (const { kind, byId, at } of order.events || []) {
      if (kind === 'dispatch' || kind === 'redispatch') dispatchedAt = at
      if (!byId || !inPeriod(at)) continue
      if (kind === 'accept') {
        const row = get(byId)
        row.stats.accepted++
        if (Number.isFinite(dispatchedAt) && dispatchedAt <= at) {
          row.acceptMs += at - dispatchedAt
          row.timed++
        }
      } else if (kind === 'decline') get(byId).stats.declined++
      else if (kind === 'giveup') get(byId).stats.giveUps++
    }

    if (!inPeriod(order.deliveredAt) || !isIncomeOrder(order)) continue
    const ids = assignedBoosterIds(order)
    for (const id of ids) {
      const { stats, buyers, repeat } = get(id)
      stats.completed++
      stats.income += boosterSplit(order, id)
      if (ids.length > 1) stats.teamOrders++
      if (order.userId) {
        if (buyers.has(order.userId)) repeat.add(order.userId)
        buyers.add(order.userId)
      }
    }
  }

  // 同一打手本期内服务过的顾客，若本期重复下单或之前已有有效完单，只算一位回头客。
  for (const order of orders) {
    if (!Number.isFinite(order.deliveredAt) || order.deliveredAt >= from || !isIncomeOrder(order)) continue
    for (const id of assignedBoosterIds(order)) {
      const row = rows.get(id)
      if (row?.buyers.has(order.userId)) row.repeat.add(order.userId)
    }
  }

  for (const { staff_id, applications, wins } of hallDecisions(sql, from, to)) {
    const { stats } = get(staff_id)
    stats.applications = applications
    stats.wins = wins
  }
  const result = new Map()
  for (const [id, { stats, buyers, repeat, timed, acceptMs }] of rows) {
    stats.customers = buyers.size
    stats.returningCustomers = repeat.size
    if (timed) stats.avgAcceptSeconds = Math.round(acceptMs / timed / 1000)
    result.set(id, stats)
  }
  return result
}
