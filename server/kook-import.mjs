// 导入 KOOK 成员名单：按 KOOK 身份标签分成客服、打手和顾客。
// 顾客建档但不开通登录。旧表可以没有 KOOK ID，重复导入时不能按昵称改别人的权益。
import { randomBytes } from 'node:crypto'
import { BOOSTER_RANKS, ROLE_TEXT } from '../src/constants/staff.js'
import { VIP_NAMES } from '../src/constants/vip.js'
import { nextCustomerId, saveCustomers } from '../src/mock/identity.js'
import { makeStaff } from '../src/mock/staff.js'
import { nextId, textLen } from '../src/mock/util.js'

export const NAME_LIMIT = { cs: 8, booster: 20 }
const VIP = /^(?:\u{1D497}|[vV])\s*([0-6])\b/u // 𝒗3 ⋆ 玩小帅

/** 从表格行里找出「服务器昵称 / 等级或身份标签 / 原始序号」三列和名单日期。 */
export function parseMembers(rows) {
  const headerAt = rows.findIndex((r) => r.some((c) => String(c).trim() === '服务器昵称'))
  if (headerAt < 0) throw new Error('表格里找不到「服务器昵称」列')
  const header = rows[headerAt].map((c) => String(c).trim())
  const nameCol = header.indexOf('服务器昵称')
  const tagCol = header.findIndex((c) => c === '等级或身份标签' || c === '身份标签')
  if (tagCol < 0) throw new Error('表格里找不到「等级或身份标签」列')
  const orderCol = header.indexOf('原始序号')
  const idCol = header.findIndex(c => /^(?:KOOK\s*)?用户\s*ID$|^KOOK\s*ID$/i.test(c))
  const stamp = rows.slice(0, headerAt).flat().map(String).find((c) => /^\d{4}-\d{2}-\d{2}/.test(c.trim()))
  const date = stamp ? stamp.trim().slice(0, 10) : ''
  const members = []
  rows.slice(headerAt + 1).forEach((r, i) => {
    const nickname = String(r[nameCol] ?? '').trim()
    if (!nickname) return
    const order = orderCol >= 0 && /^\d+$/.test(String(r[orderCol]).trim()) ? Number(r[orderCol]) : i + 1
    const kookId = idCol < 0 ? '' : String(r[idCol] ?? '').trim()
    members.push({ nickname, tag: String(r[tagCol] ?? '').trim(), order, ...(kookId && { kookId }) })
  })
  return { date, members }
}

/** 员工姓名：去掉开头的「玩神✨」「玩神丶客服✨」等前缀和结尾的【…】(…)（…）说明。 */
export function staffName(nickname) {
  let name = nickname.trim().replace(/^玩神[丶✨️\s]*(?:客服|售后)?[丶✨️\s]*/u, '')
  let before
  do {
    before = name
    name = name.replace(/\s*[【(（][^【】()（）]*[】)）]\s*$/u, '').trim()
  } while (name !== before)
  return name
}

/** 按 KOOK 身份标签分类：客服（含售后）、打手（带等级）、顾客（KOOK 等级 0～6），其余为无法识别。 */
export function classify({ nickname, tag }) {
  if (/客服|售后/.test(tag) || /客服|售后/.test(nickname)) {
    return { kind: 'cs', aftersales: /售后/.test(tag + nickname) }
  }
  const star = tag.match(/^玩神\s*⋆\s*(.+)$/u)?.[1]?.trim()
  if (star && BOOSTER_RANKS.includes(star)) return { kind: 'booster', rank: star }
  if (star === '板板') return { kind: 'customer', vipFloor: 0 }
  const vip = tag.match(VIP)
  if (vip) return { kind: 'customer', vipFloor: Number(vip[1]) }
  return { kind: 'unknown' }
}

/** 生成导入预览，不写库。 */
export function planImport(db, { date, members }) {
  const staff = db.load('staff')
  const customers = db.load('customers')
  const games = db.load('categories').map((c) => c.id)
  const label = (m) => `KOOK 名单${date ? ' ' + date : ''} 第 ${m.order} 位`
  const plan = { date, total: members.length, staff: [], skippedStaff: [], customers: [], updatedCustomers: [], sameCustomers: [], unknown: [], problems: [], games }
  const taken = new Set()
  const counts = new Map()
  for (const m of members) {
    if (classify(m).kind !== 'customer') continue
    for (const key of ['name:' + m.nickname, ...(m.kookId ? ['id:' + m.kookId] : [])]) {
      counts.set(key, (counts.get(key) || 0) + 1)
    }
  }
  for (const m of members) {
    const c = classify(m)
    if (c.kind === 'unknown') {
      plan.unknown.push(m)
      continue
    }
    if (c.kind === 'customer') {
      const kookName = m.nickname
      if (textLen(kookName) > 32) {
        plan.problems.push({ ...m, reason: 'KOOK 昵称超过 32 个字' })
        continue
      }
      const kookId = m.kookId || ''
      const row = { kookName, kookId, kookTag: m.tag, vipFloor: c.vipFloor, source: label(m) }
      const old = kookId && customers.find(x => x.kookId === kookId)
      const names = customers.filter(x => x.kookName === kookName)
      const unchanged = x => x.kookName === kookName && x.kookTag === row.kookTag && x.vipFloor === row.vipFloor
      if (kookId && (!/^[1-9]\d{0,19}$/.test(kookId) || counts.get('id:' + kookId) > 1)) {
        plan.problems.push({ ...m, reason: 'KOOK 用户 ID 格式错误或重复，请核对' })
      } else if (old) {
        if (unchanged(old)) plan.sameCustomers.push(row)
        else plan.updatedCustomers.push({ ...row, id: old.id, updatedAt: old.updatedAt })
      } else if (!kookId && counts.get('name:' + kookName) === 1 && names.length === 1 && unchanged(names[0])) {
        plan.sameCustomers.push(row)
      } else if ((!kookId && (names.length || counts.get('name:' + kookName) > 1)) || names.some(x => !x.kookId)) {
        plan.problems.push({ ...m, reason: '同名顾客缺少明确的 KOOK ID，未覆盖原档案，请人工核对' })
      } else plan.customers.push(row)
      continue
    }
    const role = c.kind
    const name = staffName(m.nickname)
    const key = role + ':' + name
    if (!name) plan.problems.push({ ...m, reason: '去掉前缀后姓名为空' })
    else if (textLen(name) > NAME_LIMIT[role]) plan.problems.push({ ...m, reason: `${ROLE_TEXT[role]}姓名最多 ${NAME_LIMIT[role]} 个字` })
    else if (taken.has(key)) plan.problems.push({ ...m, reason: `名单里重名：${name}` })
    else if (staff.some((s) => s.role === role && s.name === name)) {
      taken.add(key)
      plan.skippedStaff.push({ ...m, name, role })
    } else {
      taken.add(key)
      const identity = c.aftersales ? `${m.tag}（售后）` : m.tag
      const note = `KOOK 原昵称：${m.nickname}；KOOK 身份：${identity}（${label(m)}）`
      plan.staff.push({ ...m, name, role, rank: c.rank || '', note: Array.from(note).slice(0, 200).join('') })
    }
  }
  return plan
}

/** 预览文字：按分类汇总，列出跳过和有问题的人。 */
export function formatPlan(plan) {
  const names = (list, pick = (x) => x.name) => list.map(pick).join('、')
  const count = (list, key) => {
    const map = new Map()
    for (const x of list) map.set(key(x), (map.get(key(x)) || 0) + 1)
    return [...map].map(([k, n]) => `${k} ${n}`).join('、')
  }
  const cs = plan.staff.filter((s) => s.role === 'cs')
  const boosters = plan.staff.filter((s) => s.role === 'booster')
  const lines = [
    `KOOK 名单${plan.date ? ' ' + plan.date : ''}：共 ${plan.total} 人`,
    `新增客服 ${cs.length}：${names(cs) || '无'}`,
    `新增打手 ${boosters.length}（${count(boosters, (s) => s.rank) || '无'}）：${names(boosters) || '无'}`,
    `  打手专区先全选（${plan.games.length} 个），都不开通登录；原 KOOK 昵称写进内部备注`,
    `新增顾客 ${plan.customers.length}（${count(plan.customers, (c) => (c.vipFloor ? VIP_NAMES[c.vipFloor] : '普通')) || '无'}）`,
    `更新顾客 ${plan.updatedCustomers.length}：${names(plan.updatedCustomers, (c) => c.kookName) || '无'}`,
    `顾客无变化 ${plan.sameCustomers.length}`,
    `员工已存在、跳过 ${plan.skippedStaff.length}：${names(plan.skippedStaff) || '无'}`,
    `无法识别、跳过 ${plan.unknown.length}：${names(plan.unknown, (m) => `${m.nickname}（${m.tag || '无标签'}）`) || '无'}`,
    `有问题、跳过 ${plan.problems.length}：${names(plan.problems, (m) => `${m.nickname}（${m.reason}）`) || '无'}`,
  ]
  return lines.join('\n')
}

/**
 * 新建一条员工资料（不开通登录，密码由管理员在后台「开通登录」时设置）。打手专区先全选。
 * staff 为当前员工列表，用来分配编号和账号；不会改动它。
 */
export function newStaffRecord(staff, { name, role, rank = '', note = '', games = [], kookId, now }) {
  const id = nextId(staff, 's')
  let username = `${role === 'cs' ? 'cs' : 'booster'}_${id}`
  while (staff.some((s) => s.username === username)) username += '_'
  return makeStaff({
    id, username, name, role, createdAt: now, internalNote: note,
    games: role === 'booster' ? [...games] : [], maxActive: 3, online: false, mustChangePassword: false,
    ...(kookId && { kookId }),
    ...(role === 'booster' && { profile: { gender: '', rank, bio: '', avatar: '' } }),
  }, null, (n) => randomBytes(n).toString('hex').slice(0, n))
}

/** 在一个事务里写入预览中的新增和更新，并记一条日志。返回写入数量。 */
export function applyImport(db, plan, now = Date.now()) {
  return db.transaction(() => {
    const staff = db.load('staff')
    for (const p of plan.staff) {
      staff.push(newStaffRecord(staff, { name: p.name, role: p.role, rank: p.rank, note: p.note, games: plan.games, now }))
    }
    db.save('staff', staff)
    const customers = db.load('customers')
    for (const c of plan.customers) {
      customers.push({ id: nextCustomerId(customers, db), ...c, userId: '', note: '', createdAt: now, updatedAt: now })
    }
    for (const c of plan.updatedCustomers) {
      const old = customers.find((x) => x.id === c.id)
      if (!old || !c.kookId || old.kookId !== c.kookId || old.updatedAt !== c.updatedAt) throw new Error('档案已变化，请重新预览')
      Object.assign(old, { kookName: c.kookName, kookTag: c.kookTag, vipFloor: c.vipFloor, source: c.source, updatedAt: now })
    }
    saveCustomers(db, customers)
    const result = { staff: plan.staff.length, customers: plan.customers.length, updated: plan.updatedCustomers.length }
    db.identify('local')
    db.audit('kook.import', `员工 ${result.staff} · 顾客 ${result.customers} · 更新 ${result.updated}`)
    return result
  })
}
