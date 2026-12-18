import { ApiError } from '../src/api/errors.js'
import { fail, trimStr } from '../src/mock/util.js'
import { actionLabels, CHANNEL_PREFIXES, labelOf, MP_PREFIX } from './audit-labels.mjs'
import { digest } from './media.mjs'

const threshold = 6
const globalThreshold = 60
const windowMs = 10 * 60 * 1000
const unlockAction = 'POST /admin/audit/unlock'
const authActions = Object.keys(actionLabels).filter(k => k.startsWith('POST /auth/') || [
  'POST /admin/setup', 'POST /admin/login', 'POST /admin/logout', 'POST /admin/me/password',
  'POST /admin/staff/reset-password', 'admin.recover', unlockAction, 'POST /admin/mp/unbind',
].includes(k))
// 小程序里的绑定、解绑和改密码同样归入「登录与安全」。
authActions.push(...['POST /mp/bind/staff', 'POST /mp/bind/buyer', 'POST /mp/unbind', 'POST /admin/me/password'].map(k => MP_PREFIX + k))
const realms = { staff: '员工登录与改密', buyer: '买家登录与改密', recover: '买家找回密码' }

function account(sql, realm, id) {
  return realm === 'staff'
    ? sql.prepare('SELECT username, role, name FROM staff WHERE id=?').get(id)
    : sql.prepare("SELECT username, 'buyer' AS role, nickname AS name FROM users WHERE id=?").get(id)
}

// 每次失败与对应日志在同一个事务中入库。只保存已识别账号的资料，不记录未匹配的输入。
export function appendAudit(sql, { actor, action, target, outcome, error }) {
  const at = Date.now()
  const attempt = error?.attempt
  const [realm, id] = actor.split(':')
  const who = attempt ? account(sql, attempt.realm, attempt.subject) :
    id && (realm === 'staff' || realm === 'buyer') ? account(sql, realm, id) : null
  const reason = outcome < 400 ? null :
    attempt?.reason || (error instanceof ApiError ? error.message.slice(0, 160) : '服务处理失败')
  const row = sql.prepare('INSERT INTO audit_logs(at,actor,action,target,outcome,username,display_name,role,reason) VALUES(?,?,?,?,?,?,?,?,?)')
    .run(at, actor, action, target, outcome, who?.username ?? null, who?.name ?? null, who?.role ?? null, reason)
  if (attempt?.failed) {
    sql.prepare('DELETE FROM auth_failures WHERE at<=?').run(at - windowMs)
    sql.prepare('INSERT INTO auth_failures(audit_id,realm,subject,at) VALUES(?,?,?,?)')
      .run(row.lastInsertRowid, attempt.realm, attempt.subject, at)
  }
}

// 本地端和邀请端共用这一份窗口。成功和 429 不增加失败次数。
function windowState(sql, now) {
  const rows = sql.prepare('SELECT * FROM auth_failures WHERE at>? ORDER BY at,audit_id').all(now - windowMs)
  const globalUntil = rows.length >= globalThreshold ? rows[rows.length - globalThreshold].at + windowMs : null
  const groups = new Map()
  for (const row of rows) {
    // 手动解限只作用于选中账号，全店的短时保护仍按原来的失败时间计算。
    if (row.cleared) continue
    const key = row.realm + ':' + row.subject
    if (!groups.has(key)) groups.set(key, {
      realm: row.realm, id: row.subject, failures: 0, limit: threshold, lockedUntil: null,
      firstAt: row.at, version: 0,
    })
    const group = groups.get(key)
    group.version = Math.max(group.version, row.audit_id)
    group.clearAt = row.at + windowMs
    if (++group.failures >= threshold) group.lockedUntil = group.firstAt + windowMs
  }
  return { groups, globalUntil }
}

export function checkCredential(sql, realm, identity, username, test, reason) {
  const now = Date.now()
  const subject = identity?.id || 'unknown:' + digest(username)
  const { groups, globalUntil } = windowState(sql, now)
  const lockedUntil = groups.get(realm + ':' + subject)?.lockedUntil
  if (globalUntil || lockedUntil) {
    const seconds = Math.ceil((Math.max(globalUntil || 0, lockedUntil || 0) - now) / 1000)
    const error = new ApiError(429, '尝试次数太多，请在 ' + seconds + ' 秒后重试')
    error.attempt = { realm, subject, reason: globalUntil ? '全店验证失败次数过多，触发临时限制' : '该账号 10 分钟内验证失败 6 次，已临时限制' }
    throw error
  }
  if (!test()) {
    const error = new ApiError(400, '账号或验证信息错误')
    error.attempt = { realm, subject, failed: true,
      reason: identity ? reason : realm === 'staff' ? '员工账号不存在' : '买家账号不存在' }
    throw error
  }
}

function limitsNow(sql, now) {
  const { groups, globalUntil } = windowState(sql, now)
  const limits = []
  for (const { id, firstAt, ...group } of groups.values()) {
    if (id.startsWith('unknown:')) continue
    const person = account(sql, group.realm, id)
    if (person) limits.push({ ...group, username: person.username, role: person.role })
  }
  limits.sort((a, b) => Number(!!b.lockedUntil) - Number(!!a.lockedUntil) || b.version - a.version)
  return { globalUntil, limits, threshold, windowMs }
}

function unlock(sql, data) {
  const { realm, version } = data
  if (!Object.hasOwn(realms, realm) || typeof realm !== 'string' || typeof data.username !== 'string'
    || !Number.isSafeInteger(version) || version < 1) fail(400, '请从当前限制列表选择一个账号')
  const username = data.username.trim().toLowerCase()
  const table = realm === 'staff' ? 'staff' : 'users'
  const who = sql.prepare('SELECT id,username FROM ' + table + ' WHERE username=?').get(username)
  const state = windowState(sql, Date.now())
  const group = who && state.groups.get(realm + ':' + who.id)
  if (!group || group.version !== version) fail(409, '限制已变化或已解除，请刷新后核对')
  sql.prepare('UPDATE auth_failures SET cleared=1 WHERE realm=? AND subject=? AND cleared=0').run(realm, who.id)
  return { cleared: group.failures, target: realms[realm] + ' · ' + who.username }
}

function numberOf(value, fallback, max) {
  if (value == null || value === '') return fallback
  const n = Number(value)
  if (!Number.isSafeInteger(n) || n < 0 || n > max) fail(400, '时间或分页参数无效')
  return n
}

function listLogs(sql, data) {
  const serverNow = Date.now()
  const page = Math.max(1, numberOf(data.page, 1, 10000000))
  const size = Math.max(1, numberOf(data.size, 20, 100))
  const keyword = trimStr(data.keyword).slice(0, 80).toLowerCase()
  const conditions = ['at >= ?', 'at < ?']
  const args = [numberOf(data.from, 0, Number.MAX_SAFE_INTEGER), numberOf(data.to, Number.MAX_SAFE_INTEGER, Number.MAX_SAFE_INTEGER)]
  if (data.category) {
    if (!['auth', 'operation'].includes(data.category)) fail(400, '日志类型无效')
    conditions.push('action ' + (data.category === 'auth' ? 'IN' : 'NOT IN') + ' (SELECT value FROM json_each(?))')
    args.push(JSON.stringify(authActions))
  }
  if (data.result) {
    const results = { success: 'outcome < 400', failed: 'outcome >= 400 AND outcome <> 429', limited: 'outcome = 429' }
    if (!Object.hasOwn(results, data.result)) fail(400, '日志结果类型无效')
    conditions.push(results[data.result])
  }
  if (keyword) {
    const matched = Object.keys(actionLabels).filter(k => actionLabels[k].toLowerCase().includes(keyword))
    matched.push(...Object.keys(CHANNEL_PREFIXES).flatMap(prefix => matched.map(k => prefix + k)))
    conditions.push("(instr(lower(actor||' '||username||' '||raw_actor||' '||action||' '||target||' '||reason), ?) > 0 OR action IN (SELECT value FROM json_each(?)))")
    args.push(keyword, JSON.stringify(matched))
  }
  // 旧版只记了操作人编号和结果码。显示现有昵称作参考，不能还原的失败原因明确标注。
  const query = "WITH logs AS (" +
    "SELECT a.id, a.at, a.actor AS raw_actor, a.action, a.outcome, coalesce(a.target,'') AS target," +
    " coalesce(a.username,s.username,u.username,'') AS username," +
    " coalesce(a.role,s.role,CASE WHEN u.id IS NOT NULL THEN 'buyer' WHEN a.actor IN ('system','local') THEN 'system' ELSE 'guest' END) AS role," +
    " coalesce(a.display_name,s.name,u.nickname,CASE a.actor WHEN 'system' THEN '系统' WHEN 'local' THEN '本机维护' WHEN 'guest' THEN '访客' ELSE a.actor END) AS actor," +
    " coalesce(a.reason, CASE WHEN a.outcome=429 THEN '尝试次数过多（旧版记录）' WHEN a.outcome>=400 THEN '旧版未记录具体原因' ELSE '' END) AS reason" +
    " FROM audit_logs a LEFT JOIN staff s ON a.actor LIKE 'staff:%' AND s.id=substr(a.actor,7)" +
    " LEFT JOIN users u ON a.actor LIKE 'buyer:%' AND u.id=substr(a.actor,7)" +
    ") SELECT * FROM logs WHERE " + conditions.join(' AND ')
  const total = sql.prepare('SELECT count(*) AS n FROM (' + query + ')').get(...args).n
  const list = sql.prepare(query + ' ORDER BY at DESC,id DESC LIMIT ? OFFSET ?')
    .all(...args, size, (page - 1) * size)
    .map(({ raw_actor, ...row }) => ({ ...row, label: labelOf(row.action) }))
  return { list, total, page, size, serverNow, ...limitsNow(sql, serverNow) }
}

export function auditRoutes(db) {
  return {
    'GET /admin/audit': data => listLogs(db.sql, data),
    'POST /admin/audit/unlock': data => unlock(db.sql, data),
  }
}
