// 商城和派单弹窗仅筛选展示的候选人，已选名单始终按编号独立保存。
export function matchesBoosterName(name, keyword) {
  return (name ?? '').toLowerCase().includes((keyword ?? '').trim().toLowerCase())
}

// 买家意向与实际派单分开。旧订单只有一个意向打手。
export function preferredBoostersOf(order) {
  return order?.preferredBoosters ?? (order?.preferredBooster ? [order.preferredBooster] : [])
}

export function preferredBoosterNames(order) {
  return preferredBoostersOf(order).map((b) => b.name).join('、')
}
