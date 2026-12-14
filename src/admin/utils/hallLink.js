import { SHOP_CATEGORIES } from '../../constants/catalog.js'
import { formatOrderOption, formatPrice } from '../../utils/format.js'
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

// 动态字段只能占一行，避免额外的提醒标签或 @ 提示。
const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
  .replaceAll('<', '＜').replaceAll('>', '＞').replaceAll('@', '＠')

// 只点名买家指定的打手，不转发报名名单、订单备注或买家资料。
export function hallBroadcast(order, href) {
  const { id, goods, quantity, amount } = order
  const size = hallSizeOf(order)
  const mentions = preferredBoostersOf(order).map((b) => '@' + oneLine(b.name))
  const targeted = mentions.length >= size
  if (!targeted) mentions.unshift('@全体成员')
  const label = SHOP_CATEGORIES.find((c) => c.id === goods.categoryId)?.label
  const name = oneLine(goods.title)
  const title = label && !name.startsWith(label) ? `${label} · ${name}` : name
  return [
    mentions.join(' '),
    `【${targeted ? '定向通知' : '抢单大厅'}】${title}`,
    oneLine(formatOrderOption(goods)),
    `${oneLine(quantity)} ${oneLine(goods.unit) || '单'} · 订单金额 ¥${formatPrice(amount)} · 需 ${oneLine(size)} 人`,
    hallLink(id, href),
  ].filter(Boolean).join('\n')
}
