import { ERR } from '../api/errors.js'
import { fail } from './util.js'

// 旧订单和演示记录只有 boosterId。新派单按选择顺序保存，首人仍兼容旧字段。
export function assignedBoosterIds(order) {
  return order.boosterIds ?? (order.boosterId ? [order.boosterId] : [])
}

export function acceptedBoosterIds(order) {
  return order.acceptedBoosterIds ?? (order.acceptedAt != null ? assignedBoosterIds(order) : [])
}

export function readDispatchIds({ boosterId, boosterIds }) {
  if (boosterIds !== undefined && boosterId !== undefined) fail(ERR.BAD_REQUEST, '请只提交一份打手名单')
  const ids = boosterIds === undefined ? [boosterId] : boosterIds
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 2 ||
      ids.some((id) => typeof id !== 'string' || !id.trim()) || new Set(ids).size !== ids.length) {
    fail(ERR.BAD_REQUEST, '请选择 1 到 2 名不同的打手')
  }
  return ids
}
