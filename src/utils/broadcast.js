// 派单播报的公共规则。后台「复制播报」和 KOOK 卡片共用，保证点名范围和公开字段一致。
import { SHOP_CATEGORIES } from '../constants/catalog.js'
import { formatOrderOption, formatPrice } from './format.js'
import { preferredBoostersOf } from './orderBoosters.js'

// 动态字段只能占一行，避免额外的提醒标签或 @ 提示。
export const oneLine = (value) => String(value ?? '').replace(/\s+/g, ' ').trim()
  .replaceAll('<', '＜').replaceAll('>', '＞').replaceAll('@', '＠')

export function broadcastTitle(goods) {
  const label = SHOP_CATEGORIES.find((c) => c.id === goods.categoryId)?.label
  const name = oneLine(goods.title)
  return label && !name.startsWith(label) ? `${label} · ${name}` : name
}

/** 买家指定人数已满时只点名指定打手，否则同时提醒全体。 */
export function hallAudience(order, size) {
  const preferred = preferredBoostersOf(order)
  const targeted = preferred.length >= size
  return { preferred, targeted, everyone: !targeted }
}

/** 只含商品、套餐、数量、订单金额和人数，不带买家资料、备注或报名名单。 */
export function orderSummary(order, size) {
  const { goods, quantity, amount } = order
  return {
    title: broadcastTitle(goods),
    option: oneLine(formatOrderOption(goods)),
    amount: '¥' + formatPrice(amount),
    line: `${oneLine(quantity)} ${oneLine(goods.unit) || '单'} · 订单金额 ¥${formatPrice(amount)}` + (size ? ` · 需 ${oneLine(size)} 人` : ''),
  }
}
