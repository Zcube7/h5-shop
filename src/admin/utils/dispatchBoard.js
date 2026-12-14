import { SERVICE_STATUSES } from '../../constants/order.js'
import { formatOrderOption } from '../../utils/format.js'
import { preferredBoostersOf } from '../../utils/orderBoosters.js'

// 固排是当前双向绑定的关系，不能从派单或报名的两个人推断。
export function rosterPairs(boosters) {
  const byId = new Map(boosters.map((b) => [b.id, b]))
  const seen = new Set()
  const pairs = []
  for (const b of boosters) {
    const peer = byId.get(b.partner?.id)
    if (!peer || peer === b || peer.partner?.id !== b.id || seen.has(b.id)) continue
    pairs.push([b, peer])
    seen.add(peer.id)
  }
  return pairs
}

/** 按派单流程合并各组，保留服务端排好的 VIP 优先级与等待顺序。 */
export function filterBoardOrders(columns, { status = '', keyword = '', boosterId = '' } = {}) {
  const rows = SERVICE_STATUSES
    .filter((key) => !status || key === status)
    .flatMap((key) => columns?.[key] ?? [])
  const term = String(keyword ?? '').trim().toLowerCase()
  if (!term && !boosterId) return rows

  return rows.filter((order) => {
    const assigned = order.boosters?.length ? order.boosters : order.booster ? [order.booster] : []
    const players = [...assigned, ...preferredBoostersOf(order)]
    if (boosterId && order.boosterId !== boosterId && !order.boosterIds?.includes(boosterId)
      && !players.some((b) => b.id === boosterId)) return false
    if (!term) return true

    const goods = order.goods ?? {}
    return [
      order.id, goods.id, goods.title, goods.optionLabel, formatOrderOption(goods),
      order.buyer?.nickname, order.buyer?.id, order.userId, order.cs?.name,
      ...players.map((b) => b.name),
    ].some((value) => String(value ?? '').toLowerCase().includes(term))
  })
}
