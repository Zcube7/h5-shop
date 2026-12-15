import { ROLE_TEXT } from '@/constants/staff'

export const auditRoles = { ...ROLE_TEXT, buyer: '买家', guest: '访客', system: '系统' }
export const realmText = { staff: '登录与改密', buyer: '登录与改密', recover: '找回密码' }

// 日期控件给出日历日期，结束日整天都要包含在查询里。
export function auditCriteria({ keyword, category, result, from, to }) {
  const start = date => Date.parse(date + 'T00:00:00+08:00')
  return {
    keyword: keyword.trim(), category, result,
    from: from ? start(from) : '',
    to: to ? start(to) + 86_400_000 : '',
  }
}

export function knownLimit(row) {
  if (!row.username?.trim() || !Number.isSafeInteger(row.version) || row.version < 1) return false
  if (row.realm === 'staff') return Object.hasOwn(ROLE_TEXT, row.role)
  return ['buyer', 'recover'].includes(row.realm) && row.role === 'buyer'
}

export function countdown(ms) {
  const seconds = Math.max(0, Math.ceil(ms / 1000))
  const minutes = Math.floor(seconds / 60)
  return (minutes ? minutes + ' 分 ' : '') + (seconds % 60) + ' 秒'
}
