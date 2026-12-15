// 假后端里到处用到的小工具。都是纯函数，浏览器和 Node（测试）里都能跑。
import { ApiError } from '../api/errors.js'

export const MINUTE = 60 * 1000
export const HOUR = 60 * MINUTE
export const DAY = 24 * HOUR

export const DIGITS = '0123456789'
export const UPPER = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789' // 去掉了容易看错的 I O 0 1
export const LOWER = 'abcdefghijkmnpqrstuvwxyz23456789'
export const ALNUM = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnpqrstuvwxyz23456789'

export const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)))

export function fail(code, message) {
  throw new ApiError(code, message)
}

/** 按字符数（不是字节）算长度，中文、emoji 都算 1 个 */
export const textLen = (s) => Array.from(String(s ?? '')).length

export const trimStr = (v) => String(v ?? '').trim()

export const isStoredImage = (url) => /^\/api\/files\/[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(url)
export const isImageData = (url) => /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/]+={0,2}$/.test(url)

/** 把 v 当整数读；读不出来返回 NaN（调用方配合范围判断报错） */
export function toInt(v) {
  if (v === '' || v === null || v === undefined || typeof v === 'boolean') return NaN
  const n = Number(v)
  return Number.isInteger(n) ? n : NaN
}

export const inRange = (n, min, max) => Number.isInteger(n) && n >= min && n <= max

export function makeRandStr(random) {
  return (len, chars = UPPER) => Array.from({ length: len }, () => chars[Math.floor(random() * chars.length)]).join('')
}

/** 分页：page 从 1 开始，size 最大 maxSize */
export function paginate(source, page, size, maxSize = 50) {
  const p = Math.max(1, toInt(page) || 1)
  const s = Math.min(maxSize, Math.max(1, toInt(size) || 10))
  return { list: source.slice((p - 1) * s, p * s), page: p, size: s, total: source.length, hasMore: p * s < source.length }
}

/** 下一个顺序编号：g120 → g121，c8 → c9 */
export function nextId(list, prefix, width = 0) {
  let max = 0
  for (const x of list) {
    const n = Number(String(x.id).slice(prefix.length))
    if (String(x.id).startsWith(prefix) && Number.isInteger(n)) max = Math.max(max, n)
  }
  return `${prefix}${String(max + 1).padStart(width, '0')}`
}

const pad = (n) => String(n).padStart(2, '0')

/** 当地时间那一天的 0 点 */
export function dayStart(ts, offsetDays = 0) {
  const d = new Date(ts)
  d.setHours(0, 0, 0, 0)
  if (offsetDays) d.setDate(d.getDate() + offsetDays)
  return d.getTime()
}

/** 当地时间那个月 1 号 0 点 */
export function monthStart(ts, offsetMonths = 0) {
  const d = new Date(ts)
  return new Date(d.getFullYear(), d.getMonth() + offsetMonths, 1).getTime()
}

export function dateKey(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** 订单号：下单时刻 yyyyMMddHHmmss + 4 位随机数 */
export function orderStamp(ts) {
  const d = new Date(ts)
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`
}

const BOM = String.fromCharCode(0xfeff)

/**
 * 生成 CSV 文本：开头带 BOM，Excel 直接打开不乱码。
 * 以 = + - @ 开头的文字前面加单引号，防止 Excel 把它当公式执行。
 */
export function toCsv(header, rows) {
  const cell = (v) => {
    let s = v === null || v === undefined ? '' : String(v)
    if (/^[=+\-@]/.test(s)) s = `'${s}`
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s
  }
  return `${BOM}${[header, ...rows].map((r) => r.map(cell).join(',')).join('\r\n')}`
}
