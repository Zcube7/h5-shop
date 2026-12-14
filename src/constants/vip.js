// 金额单位为分，按累计有效消费识别等级。
export const VIP_NAMES = ['普通', 'VIP1', 'VIP2', 'VIP3', 'VIP4', 'VIP5', 'VIP6']
export const VIP_COLORS = ['#909399', '#409eff', '#b9700b', '#9b59b6', '#6060bd', '#ba4272', '#993b25']
export const DEFAULT_VIP_THRESHOLDS = [300000, 500000, 1000000, 2000000, 5000000, 8000000]
export const FAMILY_SIZES = [0, 2, 4, 8, 14, 20, 30]
export const FAMILY_FIRST_PICK = FAMILY_SIZES[1] // 第一次选满两人，后续可分批补足已解锁的名额
export const discountText = (rate) => rate < 100 ? `${rate / 10} 折` : '原价'

// 在选定打手后核算最终单价，按分四舍五入。小窝优惠与其他优惠互斥。
export function servicePrice(item, boosters = []) {
  const family = item.familyRate && (Array.isArray(boosters) ? boosters.some((b) => b.family) : boosters?.family)
  const rate = family ? item.familyRate : item.rate
  const benefit = family ? '小窝打手' : item.benefit || ''
  return { rate, benefit, price: Math.max(1, Math.round(item.price * rate / 100)) }
}
