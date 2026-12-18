import { centsToYuan } from '@shared/utils/money.js'

export const yuan = (cents) => '¥' + centsToYuan(cents)

const pad = (n) => String(n).padStart(2, '0')

/** 时间戳 → '12-18 16:05'（带年份：'2026-12-18 16:05'）。一律按北京时间，和后台一致，不跟手机时区走。 */
export function dateTime(ts, year = false) {
  if (!ts) return '—'
  const d = new Date(ts + 8 * 3600 * 1000)
  const day = `${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`
  return year ? d.getUTCFullYear() + '-' + day : day
}

/** 时长 → '不到 1 分钟' / '5 分钟' / '2 小时 10 分' / '3 天 4 小时' */
export function duration(ms) {
  const minutes = Math.floor(Math.max(0, ms) / 60000)
  if (minutes < 1) return '不到 1 分钟'
  if (minutes < 60) return minutes + ' 分钟'
  const hours = Math.floor(minutes / 60)
  if (hours < 24) return hours + ' 小时' + (minutes % 60 ? ' ' + (minutes % 60) + ' 分' : '')
  return Math.floor(hours / 24) + ' 天' + (hours % 24 ? ' ' + (hours % 24) + ' 小时' : '')
}

// 和 H5 商城的 formatOptionLabel 相同：套餐末尾的保底金额前标一个「保」。
const guaranteed = (label) => (label || '').replace(/(^\s*|·\s*)(\d+(?:\.\d+)?(?:[W万]|亿(?:\d+[W万])?))(\s*)$/i, '$1保$2$3')

/** 套餐名：'单陪 · 末日预言家 · 保1888W' */
export const optionText = ({ optionGroup, optionLabel }) => [optionGroup, guaranteed(optionLabel)].filter(Boolean).join(' · ')
