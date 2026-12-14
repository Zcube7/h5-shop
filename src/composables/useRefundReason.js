// 申请退款时选原因。弹层（RefundReasonSheet）挂在 App.vue 里只放一份，
// 订单列表、订单详情都通过 askRefundReason() 打开它，拿到原因文字；用户关掉弹层得到 null。
import { reactive } from 'vue'
import { REFUND_REASONS, SERVICE_STATUSES } from '@/constants/order'

export const OTHER_REASON = REFUND_REASONS[REFUND_REASONS.length - 1] // 「其他原因」要写说明

export const refundSheet = reactive({
  show: false,
  service: false,
  tip: '',
  reason: '',
  note: '',
  resolve: null,
})

function refundTip(order) {
  if (order.goods.deliverMode === 'service') {
    const tip = SERVICE_STATUSES.includes(order.status)
      ? '提交后服务流程会暂停。撤销申请或审核未通过时，订单将继续处理。'
      : '提交后由客服审核。'
    return tip + '如需退费，客服会联系你线下处理。'
  }
  if (order.status === 'delivering') return '提交后由商家审核，同意后款项原路退回。'
  return '商家同意退款后，款项原路退回，已交付的内容将标记为失效。'
}

/** @returns {Promise<string|null>} 退款原因；取消返回 null */
export function askRefundReason(order) {
  refundSheet.resolve?.(null) // 上一个还没关就被新的顶掉
  return new Promise((resolve) => {
    Object.assign(refundSheet, {
      show: true,
      service: order.goods.deliverMode === 'service',
      tip: refundTip(order),
      reason: '',
      note: '',
      resolve,
    })
  })
}

export function finishRefundSheet(result) {
  const resolve = refundSheet.resolve
  refundSheet.resolve = null
  refundSheet.show = false
  resolve?.(result)
}
