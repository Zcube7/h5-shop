// 金额单位为分，按累计有效消费识别等级。
export const VIP_NAMES = ['普通', 'VIP1', 'VIP2', 'VIP3', 'VIP4', 'VIP5', 'VIP6']
export const VIP_COLORS = ['#909399', '#409eff', '#b9700b', '#9b59b6', '#6060bd', '#ba4272', '#993b25']
export const DEFAULT_VIP_THRESHOLDS = [300000, 500000, 1000000, 2000000, 5000000, 8000000]
export const FAMILY_SIZES = [0, 2, 4, 8, 14, 20, 30]
export const FAMILY_FIRST_PICK = FAMILY_SIZES[1] // 第一次选满两人，后续可分批补足已解锁的名额
export const discountText = (rate) => rate < 100 ? `${rate / 10} 折` : '原价'

/** VIP1～VIP6 的称号，按权益海报的六列排列。 */
export const VIP_TITLES = ['玩乐', '玩小酱', '玩小帅', '玩大仙', '玩神魔', '玩神']

/** 某个等级（1～6）的权益明细：[名称, 内容][]，这个等级没有的权益不列出。H5 商城和小程序的 VIP 权益页共用。 */
export function vipBenefits(n) {
  const trial = n <= 3
    ? `118 元绝密体验，重置 ${[1, 2, 4][n - 1]} 次`
    : `268 元绝密周体验，每周${n === 4 ? '重置 1 次' : '无限重置'}`
  const weekly = n <= 2 ? '绝密趣味单 9.7 折' : n <= 4 ? '绝密趣味单 9.5 折' : '机密趣味单 9.7 折'
  const order = ['', '小窝打手绝密陪玩 9.7 折', '小窝打手绝密陪玩 9.5 折', '小窝打手机密陪玩 9.7 折', '绝密全价单 9.7 折', '绝密全价单 9.5 折']
  const custom = ['', '', '1 次', '2 次', '冠名定制单', '冠名定制单 2 次']
  const birthday = n <= 2 ? `绝密全价单 ${n === 1 ? '9.5' : '9.3'} 折` : `${VIP_TITLES[n - 1]}生日福利`
  const season = ['', '', '', '赛季 33 娱乐单陪 1 小时', '赛季 33 娱乐双陪 1 小时', '每赛季永久免费帮做']
  return [
    ['每周一次', weekly],
    ['点单福利', order[n - 1]],
    ['体验福利', trial],
    ['优先派单', '无限期'],
    ['定制趣味玩法', custom[n - 1]],
    ['VIP 小家庭', `${FAMILY_SIZES[n]} 名`],
    ['KOOK 专属频道', '玩神大别野'],
    ['指定陪玩微信', n >= 3 && `${[1, 2, 4, 6][n - 3]} 名`],
    ['店长微信对接', n >= 4 && '支持'],
    ['生日福利', birthday],
    ['赛季礼遇', season[n - 1]],
  ].filter(([, value]) => value)
}

/** KOOK 未自定义角色颜色（color = 0）时的默认圆点灰 */
export const DEFAULT_KOOK_ROLE_COLOR = '#99aab5'

/** 后台词条配色快捷色板（兼顾 KOOK 深色与浅色背景辨识度） */
export const KOOK_TAG_PALETTE = [
  '#409eff', '#2dd4bf', '#22c55e', '#e6a23c', '#f97316',
  '#f43f5e', '#ec4899', '#a855f7', '#6366f1', '',
]

/** VIP1～VIP6 默认对应的 KOOK 身份组词条配置 */
export const DEFAULT_VIP_TAGS = Object.freeze([
  Object.freeze({ roleId: '', name: '𝒗1 ⋆ 玩乐', color: '#409eff', colorEnd: '' }),
  Object.freeze({ roleId: '', name: '𝒗2 ⋆ 玩小酱', color: '#e6a23c', colorEnd: '' }),
  Object.freeze({ roleId: '', name: '𝒗3 ⋆ 玩小帅', color: '#a855f7', colorEnd: '' }),
  Object.freeze({ roleId: '', name: '𝒗4 ⋆ 玩大仙', color: '#6366f1', colorEnd: '' }),
  Object.freeze({ roleId: '', name: '𝒗5 ⋆ 玩大神', color: '#ec4899', colorEnd: '' }),
  Object.freeze({ roleId: '', name: '𝒗6 ⋆ 玩神', color: '#f43f5e', colorEnd: '' }),
])

/** 校验并规范化十六进制颜色（支持 #rgb / #rrggbb；空字符串表示 KOOK 默认无颜色；非法返回 null）。 */
export function normalizeHexColor(raw) {
  if (raw == null) return ''
  const s = String(raw).trim()
  if (!s) return ''
  if (/^#[0-9a-fA-F]{3}$/.test(s)) {
    return ('#' + s[1] + s[1] + s[2] + s[2] + s[3] + s[3]).toLowerCase()
  }
  if (/^#[0-9a-fA-F]{6}$/.test(s)) return s.toLowerCase()
  return null
}

/** KOOK 角色十进制色值（1 ~ 0xFFFFFF）转 #rrggbb；0 或无效值返回空字符串。 */
export function kookIntToHex(value) {
  const n = Number(value)
  if (!Number.isInteger(n) || n <= 0 || n > 0xffffff) return ''
  return '#' + n.toString(16).padStart(6, '0')
}

/** 从 KOOK 角色对象提取主色与可选渐变尾色（兼容纯色 color 与助力服务器 gradient_color）。 */
export function extractKookRoleColors(role) {
  const toHex = (c) => (typeof c === 'string' && c.trim().startsWith('#') ? normalizeHexColor(c) || '' : kookIntToHex(c))
  if (Array.isArray(role?.gradient_color) && role.gradient_color.length >= 2) {
    const start = toHex(role.gradient_color[0])
    const end = toHex(role.gradient_color[1])
    if (start && end && start !== end) return { color: start, colorEnd: end }
    if (start) return { color: start, colorEnd: '' }
  }
  return { color: kookIntToHex(role?.color), colorEnd: '' }
}

/** 从顾客名册统计各 VIP 等级（1～6）最常见的非空 KOOK 标签，供尚未保存自定义词条的店铺自动兜底。 */
export function inferRosterVipTagNames(customers = []) {
  const countsByLevel = new Map()
  for (const c of Array.isArray(customers) ? customers : []) {
    const lv = Number(c?.vipFloor)
    const tag = String(c?.kookTag || '').trim()
    if (!Number.isInteger(lv) || lv < 1 || lv >= VIP_NAMES.length || !tag) continue
    let map = countsByLevel.get(lv)
    if (!map) countsByLevel.set(lv, (map = new Map()))
    map.set(tag, (map.get(tag) || 0) + 1)
  }
  const result = new Map()
  for (const [lv, map] of countsByLevel) {
    let bestTag = ''
    let bestCount = 0
    for (const [tag, count] of map) {
      if (count > bestCount) {
        bestTag = tag
        bestCount = count
      }
    }
    if (bestTag) result.set(lv, bestTag)
  }
  return result
}

/** 规范化 VIP1～VIP6 对应 Tag 列表；未显式保存过时优先参考名册已有标签，再用默认配置兜底。 */
export function normalizeVipTags(raw, customers = []) {
  const hasSaved = Array.isArray(raw) && raw.length > 0
  const rosterNames = hasSaved ? null : inferRosterVipTagNames(customers)
  return DEFAULT_VIP_TAGS.map((def, i) => {
    if (!hasSaved) {
      return { ...def, name: rosterNames.get(i + 1) || def.name }
    }
    const item = raw[i] && typeof raw[i] === 'object' ? raw[i] : {}
    const roleId = /^[1-9]\d{0,19}$/.test(String(item.roleId || '').trim()) ? String(item.roleId).trim() : ''
    const name = item.name !== undefined ? String(item.name || '').trim().slice(0, 40) : def.name
    const parsedColor = item.color !== undefined ? normalizeHexColor(item.color) : def.color
    const color = parsedColor === null ? def.color : parsedColor
    const parsedEnd = color && item.colorEnd !== undefined ? normalizeHexColor(item.colorEnd) : ''
    const colorEnd = parsedEnd && parsedEnd !== color ? parsedEnd : ''
    return { roleId, name, color, colorEnd }
  })
}

// 在选定打手后核算最终单价，按分四舍五入。小窝优惠与其他优惠互斥。
export function servicePrice(item, boosters = []) {
  const family = item.familyRate && (Array.isArray(boosters) ? boosters.some((b) => b.family) : boosters?.family)
  const rate = family ? item.familyRate : item.rate
  const benefit = family ? '小窝打手' : item.benefit || ''
  return { rate, benefit, price: Math.max(1, Math.round(item.price * rate / 100)) }
}
