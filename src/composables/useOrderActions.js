import { showConfirmDialog, showToast } from 'vant'
import { useRouter } from 'vue-router'
import { cancelOrder, cancelRefund, refundOrder } from '@/api/order'
import { askRefundReason } from './useRefundReason'

/**
 * 订单列表和订单详情共用的操作。
 * cancel / refund / refundCancel 返回更新后的订单；用户点了「再想想」或接口失败（已弹过提示）返回 null。
 */
export function useOrderActions() {
  const router = useRouter()

  async function confirm(title, message, confirmButtonText) {
    try {
      await showConfirmDialog({ title, message, confirmButtonText, cancelButtonText: '再想想' })
      return true
    } catch {
      return false
    }
  }

  async function cancel(order) {
    if (!(await confirm('取消订单', '确定要取消这个订单吗？', '取消订单'))) return null
    try {
      const o = await cancelOrder(order.id)
      showToast('订单已取消')
      return o
    } catch {
      return null
    }
  }

  // 申请退款：先选原因，提交后进「退款中」等商家审核
  async function refund(order) {
    const reason = await askRefundReason(order)
    if (reason === null) return null
    try {
      const o = await refundOrder(order.id, reason)
      showToast('已提交，等待商家审核')
      return o
    } catch {
      return null
    }
  }

  async function refundCancel(order) {
    if (!(await confirm('撤销退款申请', '撤销后订单恢复原来的状态，之后仍可再次申请。', '撤销申请'))) return null
    try {
      const o = await cancelRefund(order.id)
      showToast('已撤销退款申请')
      return o
    } catch {
      return null
    }
  }

  // 去订单详情页并自动弹出收银台
  const pay = (order) => router.push({ path: `/order/${order.id}`, query: { pay: '1' } })

  const rebuy = (order) =>
    router.push({ path: '/order/confirm', query: { goodsId: order.goods.id, qty: String(order.quantity) } })

  const view = (order) => router.push(`/order/${order.id}`)

  return { cancel, refund, refundCancel, pay, rebuy, view }
}
