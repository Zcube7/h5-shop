import { hallAudience, oneLine, orderSummary } from '../../utils/broadcast.js'
import { preferredBoostersOf } from '../../utils/orderBoosters.js'

// 保留部署目录，丢弃当前页的登录参数、路由和 URL 凭据。
export function hallLink(orderId, href = window.location.href) {
  const url = new URL('admin.html', href)
  url.username = url.password = ''
  url.hash = '/b/hall/' + encodeURIComponent(orderId)
  return url.href
}

export function needsPair(order) {
  return preferredBoostersOf(order).length >= 2 || !!order.hallGroups?.some((group) => group.members.length === 2)
}

export function hallSizeOf(order) {
  if (needsPair(order)) return 2
  return order.hallSize ?? (order.goods.optionGroup === '单陪' ? 1 : 2)
}

// 只点名买家指定的打手，不转发报名名单、订单备注或买家资料。
export function hallBroadcast(order, href) {
  const size = hallSizeOf(order)
  const { preferred, targeted } = hallAudience(order, size)
  const mentions = preferred.map((b) => '@' + oneLine(b.name))
  if (!targeted) mentions.unshift('@全体成员')
  const summary = orderSummary(order, size)
  return [
    mentions.join(' '),
    `【${targeted ? '定向通知' : '抢单大厅'}】${summary.title}`,
    summary.option,
    summary.line,
    hallLink(order.id, href),
  ].filter(Boolean).join('\n')
}
