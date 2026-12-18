// 顾客看订单用到的文字和判断，和 H5 商城的写法保持一致。
// 小程序里不提线下结算、线下退费这类话：付款和退费都不在小程序里发生，有事找负责客服。
import { SERVICE_STATUSES, STATUS_ACTIONS, STATUS_META, statusText } from '@shared/constants/order.js'

const AFTERSALE = { refunding: '售后审核中', refunded: '售后已处理' }
const SHORT = { dispatching: '待安排', assigned: '待接单', ...AFTERSALE }

/** 列表卡片右上角的状态 */
export const statusLabel = (order) => SHORT[order.status] || statusText(order.status, true)
export const statusColor = (order) => STATUS_META[order.status]?.color || '#969799'
/** 详情页顶部的大标题 */
export const statusTitle = (order) => AFTERSALE[order.status] || STATUS_META[order.status]?.title || statusText(order.status, true)

/** 大标题下面的说明，一行一句 */
export function statusNotes(order) {
  switch (order.status) {
    case 'dispatching':
      return [(order.releasedAt ? '客服已开放打手报名，正在安排人选。' : '请留意客服消息。') + (order.canCancel ? '派单前可取消订单。' : '')]
    case 'assigned':
      return ['等待打手接单。如需调整安排，请联系负责客服。']
    case 'awaitingStart':
      return ['请留意负责客服的开局安排。']
    case 'serving':
    case 'confirming':
      return ['结单后可在这里查看服务结果。']
    case 'completed':
      return ['已结单，如有疑问请联系客服。']
    case 'refunding':
      return [
        (SERVICE_STATUSES.includes(order.refundFrom) ? '服务流程已暂停，等待客服审核。' : '等待客服审核。') + '客服会联系你确认处理方式。',
        ...(order.refundReason ? ['申请原因：' + order.refundReason] : []),
      ]
    case 'cancelled':
      return order.cancelReason ? [order.cancelReason] : []
    case 'refunded':
      return [(order.refundReason ? order.refundReason + ' · ' : '') + '处理进度请联系负责客服。']
    default:
      return []
  }
}

/** 列表卡片上的一句进度提示 */
export function cardHint(order) {
  if (SERVICE_STATUSES.includes(order.status)) return STATUS_META[order.status].title
  return order.status === 'refunding' ? '等待客服处理' : ''
}

/** 现在能不能做这个操作：cancel 取消订单、refund 申请售后、refundCancel 撤销申请。后端还会再校验一次。 */
export function can(order, action) {
  if (!STATUS_ACTIONS[order.status]?.includes(action)) return false
  if (action === 'cancel') return !!order.canCancel
  if (action === 'refund') return !!order.canRefund
  return action === 'refundCancel'
}

export const STEPS = ['客服派单', '打手接单', '等待开始', '打手服务', '结单']

/** 服务进度走到第几步（0 起，5 表示全部完成）。已取消等没有进度可看的状态返回 -1。申请售后期间按申请前的进度显示。 */
export function stepOf(order) {
  const stage = order.status === 'refunding' ? order.refundFrom : order.status
  return stage === 'completed' ? STEPS.length : SERVICE_STATUSES.indexOf(stage)
}

/** 申请售后前告诉顾客会发生什么 */
export const refundTip = (order) =>
  (SERVICE_STATUSES.includes(order.status) ? '提交后服务流程会暂停。撤销申请或审核未通过时，订单将继续处理。' : '提交后由客服审核。') + '客服会联系你确认处理方式。'

export const contactLabel = (type) => ({ wechat: '微信号', kook: 'KOOK 昵称' })[type] || 'QQ 号'

/** 下单时选的意向打手，旧订单只有一个 */
export const preferredNames = (order) =>
  (order.preferredBoosters ?? (order.preferredBooster ? [order.preferredBooster] : [])).map((b) => b.name).join('、')

/** 申请售后提交的原因：选了「其他原因」只交说明，其余是「原因：补充说明」 */
export const OTHER_REASON = '其他原因'
export function refundReason(reason, note) {
  const text = (note || '').trim()
  if (reason === OTHER_REASON) return text
  return text ? `${reason}：${text}` : reason
}
