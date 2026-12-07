// 元 ↔ 分。按字符串拆整数和小数部分换算，不用浮点乘法（19.9 * 100 = 1989.9999999999998）。

/**
 * '19.9' → 1990，'0.05' → 5，'12' → 1200。
 * 读不出来（空、非数字、负数、超过两位小数）返回 null。
 */
export function yuanToCents(input) {
  const s = String(input ?? '').trim()
  const m = /^(\d+)(?:\.(\d{0,2}))?$/.exec(s)
  if (!m) return null
  const cents = Number(m[1]) * 100 + Number((m[2] || '').padEnd(2, '0'))
  return Number.isSafeInteger(cents) ? cents : null
}

/** 1990 → '19.90'；给输入框回填用（展示价格仍用 formatPrice） */
export function centsToYuan(cents) {
  const n = Number(cents)
  if (!Number.isInteger(n)) return ''
  const sign = n < 0 ? '-' : ''
  const abs = Math.abs(n)
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`
}
