import { showConfirmDialog, showToast } from 'vant'
import { useRouter } from 'vue-router'
import { cancelOrder, cancelRefund, refundOrder } from '@/api/order'
import { STATUS_ACTIONS } from '@/constants/order'
import { askRefundReason } from './useRefundReason'

// 订单列表和详情遵循同一份操作权限，服务订单不打开收银台。
export function canOrderAction(order, action) {
  if (!order || !STATUS_ACTIONS[order.status]?.includes(action)) return false
  const service = order.goods.deliverMode === 'service'
  if (action === 'pay') return !service
  if (action === 'cancel') return order.canCancel ?? !service
  if (action === 'refund') return !!order.canRefund
  if (action === 'rebuy') return !order.goods.retired
  return true
}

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
      showToast(order.goods.deliverMode === 'service' ? '已提交，等待客服处理' : '已提交，等待商家审核')
      return o
    } catch {
      return null
    }
  }

  async function refundCancel(order) {
    const label = order.goods.deliverMode === 'service' ? '售后申请' : '退款申请'
    if (!(await confirm('撤销' + label, '撤销后订单恢复原来的状态，之后仍可再次申请。', '撤销申请'))) return null
    try {
      const o = await cancelRefund(order.id)
      showToast('已撤销' + label)
      return o
    } catch {
      return null
    }
  }

  // 去订单详情页并自动弹出收银台
  const pay = (order) => router.push({ path: `/order/${order.id}`, query: { pay: '1' } })

  const rebuy = (order) =>
    order.goods.deliverMode === 'service'
      ? router.push({ path: `/goods/${order.goods.id}`, query: { book: '1' } })
      : router.push({ path: '/order/confirm', query: { goodsId: order.goods.id, qty: String(order.quantity) } })

  const view = (order) => router.push(`/order/${order.id}`)

  return { cancel, refund, refundCancel, pay, rebuy, view }
}
