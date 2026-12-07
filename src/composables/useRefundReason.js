// 申请退款时选原因。弹层（RefundReasonSheet）挂在 App.vue 里只放一份，
// 订单列表、订单详情都通过 askRefundReason() 打开它，拿到原因文字；用户关掉弹层得到 null。
import { reactive } from 'vue'
import { REFUND_REASONS } from '@/constants/order'

export const OTHER_REASON = REFUND_REASONS[REFUND_REASONS.length - 1] // 「其他原因」要写说明

export const refundSheet = reactive({
  show: false,
  delivering: false, // 待发货的订单：提示文案不提「兑换码失效」
  reason: '',
  note: '',
  resolve: null,
})

/** @returns {Promise<string|null>} 退款原因；取消返回 null */
export function askRefundReason(order) {
  refundSheet.resolve?.(null) // 上一个还没关就被新的顶掉
  return new Promise((resolve) => {
    Object.assign(refundSheet, {
      show: true,
      delivering: order?.status === 'delivering',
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
