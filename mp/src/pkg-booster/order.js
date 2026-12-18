// 打手看订单时用的文字，和网页后台的打手工作台保持一致。
import { STATUS_META } from '@shared/constants/order.js'
import { yuan } from '../utils/format.js'

/** 状态文字和颜色。「已完成」里也有售后退款结束的订单；售后处理期间订单是暂停的。 */
export function statusOf(order) {
  if (order.paused) return { text: '售后处理中', color: '#a86200' }
  return STATUS_META[order.status === 'refunded' ? 'refunded' : order.stage] || STATUS_META[order.status] || { text: order.status, color: '#969799' }
}

/** 两人单里，现在轮到谁、该等什么。 */
export function teamHint(order) {
  if (order.paused) return ''
  if (order.teamSize === 2 && order.status === 'assigned' && order.acceptedByMe) return '你已接单，等待队友接单'
  if (order.actions.includes('accept')) {
    if (order.teamSize < 2) return ''
    return order.acceptedCount ? '队友已接单，等你接单' : '两人都接单后，等待客服开始服务'
  }
  if (order.actions.includes('report') && order.teamSize === 2) return '任意一人可代表两人报单'
  return ''
}

export const incomeLabel = (order) => (order.status === 'refunded' ? '售后完成，不计收入' : order.incomeCounted ? '本人收入' : '本人预计收入')
export const incomeAmount = (order) => (order.status === 'refunded' ? '—' : yuan(order.split))
export const shareText = (order) => (order.teamSize === 2 ? `全组分成 ${order.ratio}%` : `分成 ${order.ratio}%`)

const WAIT = { assigned: '派单后已等', awaitingStart: '接单后已等', serving: '已服务', confirming: '报单后已等' }

/** 这一步已经等了多久的说明文字的前半句，和计时的起点。 */
export function waitOf(order, now) {
  const label = WAIT[order.stage]
  if (!label) return null
  const since = order.stage === 'serving' ? order.startedAt : order.stage === 'awaitingStart' ? order.acceptedAt : null
  return { label, ms: now - (since ?? order.stateAt ?? order.dispatchedAt ?? now) }
}
