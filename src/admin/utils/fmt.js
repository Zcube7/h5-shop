// 后台展示用的格式化（金额一律是整数「分」）
import { REAL_BACKEND } from '@/config'
import { formatTime } from '@/utils/format'

// 日期选择器按浏览器所在时区生成时间戳。真实版按所选日历日期的北京时间零点查询。
export function dayStart(value) {
  if (!value) return ''
  if (!REAL_BACKEND) return Number(value)
  const d = new Date(Number(value))
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), -8)
}

const yuanFmt = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const intFmt = new Intl.NumberFormat('zh-CN')

/** 12345 → '¥123.45'；大额带千分位 */
export const yuan = (cents) => `¥${yuanFmt.format((Number(cents) || 0) / 100)}`

/** 概览卡片用：超过 1 万显示「1.23 万」 */
export function yuanShort(cents) {
  const v = (Number(cents) || 0) / 100
  return Math.abs(v) >= 10000 ? `¥${(v / 10000).toFixed(2)} 万` : `¥${yuanFmt.format(v)}`
}

export const int = (n) => intFmt.format(Number(n) || 0)

/** 门槛这类金额：整元不写小数（¥2,000），有零头照常写（¥99.50） */
export const yuanTrim = (cents) => ((Number(cents) || 0) % 100 === 0 ? `¥${intFmt.format((Number(cents) || 0) / 100)}` : yuan(cents))

/** 0.7531 → '75.3%' */
export const pct = (x, digits = 1) => `${((Number(x) || 0) * 100).toFixed(digits)}%`

/** 时间戳 → '2026-11-20 10:00' */
export const dateTime = (ts) => (ts ? formatTime(ts).slice(0, 16) : '—')

/** 时间戳 → '2026-11-20' */
export const date = (ts) => (ts ? formatTime(ts).slice(0, 10) : '—')

/** 多久以前：刚刚 / 5 分钟前 / 3 小时前 / 2 天前 / 日期 */
export function ago(ts, now = Date.now()) {
  if (!ts) return '—'
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 60) return '刚刚'
  if (s < 3600) return `${Math.floor(s / 60)} 分钟前`
  if (s < 86400) return `${Math.floor(s / 3600)} 小时前`
  if (s < 30 * 86400) return `${Math.floor(s / 86400)} 天前`
  return date(ts)
}
