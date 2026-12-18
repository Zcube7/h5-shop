// 顾客在订单上的操作：订单列表和订单详情共用。
// 返回更新后的订单；用户没确认时返回 undefined；请求失败返回 false（订单多半已经变了，页面应当刷新）。
import { buyer } from '../api/index.js'
import { lost } from '../route.js'
import { confirm, copy, toast } from '../utils/ui.js'

let busy = false

async function send(call, done) {
  if (busy) return undefined
  busy = true
  try {
    const order = await call()
    toast(done)
    return order
  } catch (error) {
    if (!lost(error)) toast(error)
    return false
  } finally {
    busy = false
  }
}

export async function cancelOrder(order) {
  const sure = await confirm({ title: '取消订单', content: '确定要取消这个订单吗？', confirmText: '取消订单', cancelText: '再想想' })
  return sure ? send(() => buyer.cancel(order), '订单已取消') : undefined
}

export const requestRefund = (order, reason) => send(() => buyer.refund(order, reason), '已提交，等待客服处理')

export async function withdrawRefund(order) {
  const sure = await confirm({ title: '撤销售后申请', content: '撤销后订单恢复原来的状态，之后仍可再次申请。', confirmText: '撤销申请', cancelText: '再想想' })
  return sure ? send(() => buyer.cancelRefund(order), '已撤销售后申请') : undefined
}

/** 「联系客服」：弹出店铺留的联系方式，可以复制。 */
export async function contactShop() {
  let contact
  try {
    contact = (await buyer.shop()).contact
  } catch (error) {
    if (!lost(error)) toast(error)
    return
  }
  if (!contact) return uni.showModal({ title: '联系客服', content: '店家还没有留联系方式', showCancel: false, confirmColor: '#ee4180' })
  if (await confirm({ title: '联系客服', content: contact, confirmText: '复制', cancelText: '关闭' })) copy(contact)
}
