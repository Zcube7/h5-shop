// KOOK 成员同步：把机器人读到的服务器成员归类，给出员工绑定建议和顾客名册变更，确认后写入。
// 归类沿用导入名单的标签规则（server/kook-import.mjs）；成员列表只在内存里，不写数据库和日志。
import { BOOSTER_RANKS, ROLE_TEXT } from '../src/constants/staff.js'
import { safeKookAvatar } from '../src/utils/kookAvatar.js'
import { nextCustomerId, saveCustomers } from '../src/mock/identity.js'
import { fail, textLen } from '../src/mock/util.js'
import { classify, NAME_LIMIT, newStaffRecord, staffName } from './kook-import.mjs'

const rankScore = (rank) => BOOSTER_RANKS.length - BOOSTER_RANKS.indexOf(rank)
// 一人多个角色时取优先级最高的：客服 > 打手（等级高的优先）> 顾客（等级高的优先）> 无法识别
const score = (c) => c.kind === 'cs' ? 300 : c.kind === 'booster' ? 200 + rankScore(c.rank) : c.kind === 'customer' ? 100 + c.vipFloor : 0

/** 成员归类：返回 { kind, rank?, vipFloor?, aftersales?, tag }，tag 为起决定作用的角色名。 */
export function classifyMember(nickname, roleNames) {
  const tags = roleNames.length ? roleNames : ['']
  let best = null
  for (const tag of tags) {
    const c = { ...classify({ nickname, tag }), tag }
    if (!best || score(c) > score(best)) best = c
  }
  return best
}

/** 顾客角色（𝒗 等级、板板）：员工也可能同时是顾客，单独取等级最高的一个，没有则为 null。 */
export function customerRole(nickname, roleNames) {
  let best = null
  for (const tag of roleNames) {
    const c = classify({ nickname, tag })
    if (c.kind === 'customer' && (!best || c.vipFloor > best.vipFloor)) best = { tag, vipFloor: c.vipFloor }
  }
  return best
}

/** 导入时写进内部备注的 KOOK 原昵称 */
export const originalNickname = (note) => String(note || '').match(/KOOK 原昵称：(.+?)；/)?.[1] ?? ''

/** 把 KOOK 接口的成员整理成统一格式，并归类。机器人账号不参与。 */
export function normalizeMembers(items, roleNames) {
  return items.filter((m) => !m.bot).map((m) => {
    const nickname = String(m.nickname || m.username || '').trim()
    const roles = (m.roles || []).map((id) => roleNames.get(String(id))).filter(Boolean)
    return {
      id: String(m.id), nickname, username: String(m.username || ''), identifyNum: String(m.identify_num || ''),
      avatar: safeKookAvatar(m.avatar) || safeKookAvatar(m.vip_avatar),
      roles, ...classifyMember(nickname, roles), customer: customerRole(nickname, roles),
    }
  })
}

const memberView = ({ id, nickname, username, identifyNum, avatar, kind, rank, vipFloor, tag, customer }) =>
  ({ id, nickname, username, identifyNum, ...(avatar && { avatar }), kind, rank: rank || '', vipFloor: vipFloor ?? null, tag, customerTag: customer?.tag || '' })

/**
 * 生成预览：员工绑定建议、名册变更、只列不改的人。members 为 normalizeMembers 的结果。
 * 员工只看在职的客服和打手；已绑定给其他员工的成员不再作为候选。
 */
export function memberPlan(members, staff, customers) {
  const byId = new Map(members.map((m) => [m.id, m]))
  const boundTo = new Map(staff.filter((s) => s.kookId).map((s) => [s.kookId, s]))
  const pool = members.filter((m) => !boundTo.has(m.id))
  const rows = []
  for (const st of staff.filter((s) => (s.role === 'cs' || s.role === 'booster') && s.status === 'active')) {
    const base = { staffId: st.id, name: st.name, role: st.role, roleText: ROLE_TEXT[st.role], rank: st.profile?.rank || '' }
    if (st.kookId) {
      const m = byId.get(st.kookId)
      rows.push({ ...base, status: m ? 'bound' : 'away', kookId: st.kookId, member: m ? memberView(m) : null, candidates: [] })
      continue
    }
    const original = originalNickname(st.internalNote)
    let candidates = original ? pool.filter((m) => m.nickname === original) : []
    if (!candidates.length) candidates = pool.filter((m) => staffName(m.nickname) === st.name)
    rows.push({
      ...base, status: candidates.length === 1 ? 'auto' : candidates.length ? 'choose' : 'missing', kookId: '',
      candidates: candidates.map((m) => ({ ...memberView(m), mismatch: m.kind !== st.role })),
    })
  }
  // 同一成员被自动匹配给了两名员工：都改为需要选择。
  const autoCount = new Map()
  for (const r of rows) if (r.status === 'auto') autoCount.set(r.candidates[0].id, (autoCount.get(r.candidates[0].id) || 0) + 1)
  for (const r of rows) {
    if (r.status === 'auto' && autoCount.get(r.candidates[0].id) > 1) Object.assign(r, { status: 'choose', conflict: true })
  }
  // KOOK 上是员工、系统里没有的：按「角色 + 去前缀姓名」建议新建员工，同名的多个账号合成一条、由管理员挑。
  const proposed = new Set(rows.flatMap((r) => r.candidates.map((c) => c.id)))
  const groups = new Map()
  for (const m of members) {
    if ((m.kind !== 'cs' && m.kind !== 'booster') || boundTo.has(m.id) || proposed.has(m.id)) continue
    const name = staffName(m.nickname)
    const key = m.kind + ':' + name
    if (!groups.has(key)) groups.set(key, { key, name, role: m.kind, roleText: ROLE_TEXT[m.kind], candidates: [] })
    groups.get(key).candidates.push(memberView(m))
  }
  const newStaff = [...groups.values()].map((g) => {
    let problem = ''
    if (!g.name) problem = '去掉前缀后姓名为空'
    else if (textLen(g.name) > NAME_LIMIT[g.role]) problem = `${g.roleText}姓名最多 ${NAME_LIMIT[g.role]} 个字`
    else if (staff.some((st) => st.role === g.role && st.name === g.name)) problem = `系统里已有${g.roleText}「${g.name}」`
    return { ...g, status: g.candidates.length === 1 ? 'auto' : 'choose', problem }
  })

  // 名册：先按 KOOK ID 找，再按昵称找还没记 ID 的。员工同时有顾客角色的也算（等级取顾客角色）；
  // 但只带「板板」的员工不新增进名册，名册里已有的照常更新。
  const create = []
  const update = []
  const matched = new Set()
  let same = 0
  for (const m of members.filter((x) => x.customer)) {
    const view = { ...memberView(m), tag: m.customer.tag, vipFloor: m.customer.vipFloor }
    const sameName = customers.filter(x => !x.kookId && x.kookName === m.nickname)
    const c = customers.find(x => x.kookId === m.id) || sameName[0]
    if (!c) {
      if (m.kind !== 'customer' && !m.customer.vipFloor) continue
      create.push({ ...view, problem: '', namesake: customers.some(x => x.kookName === m.nickname) })
      continue
    }
    matched.add(c.id)
    const changes = {
      setId: !c.kookId, rename: c.kookName !== m.nickname, retag: c.kookTag !== view.tag, relevel: c.vipFloor !== view.vipFloor,
    }
    if (!Object.values(changes).some(Boolean)) {
      same += 1
      continue
    }
    update.push({
      ...view, customerId: c.id, userId: c.userId, updatedAt: c.updatedAt, linked: !!c.userId, changes,
      from: { kookName: c.kookName, kookTag: c.kookTag, vipFloor: c.vipFloor },
      problem: changes.setId && sameName.length > 1 ? '顾客中有多位同名，请在顾客管理手动核对' : '',
    })
  }
  // 同一条名册按昵称对上了多位同名成员：无法判断是谁，都跳过。
  const hits = new Map()
  for (const u of update) if (u.changes.setId) hits.set(u.customerId, (hits.get(u.customerId) || 0) + 1)
  for (const u of update) if (hits.get(u.customerId) > 1) u.problem = `KOOK 上有多位「${u.from.kookName}」，请在名册里手动核对`
  // 名册里有、但这台服务器上找不到的（离开了服务器，或改了昵称又还没记 KOOK ID）
  const rosterAway = customers.filter((c) => !matched.has(c.id)).map((c) => ({ id: c.id, kookName: c.kookName }))
  const unknown = members.filter((m) => m.kind === 'unknown').map(memberView)
  const counts = {
    members: members.length,
    staffRoles: members.filter((m) => m.kind === 'cs' || m.kind === 'booster').length,
    customerRoles: members.filter((m) => m.customer).length,
    unknown: unknown.length,
  }
  return { counts, staff: rows, newStaff, unknown, customers: { create, update, same }, rosterAway }
}

const day = (t) => {
  const d = new Date(t)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

/**
 * 应用管理员勾选的项。bind：[{ staffId, kookId }] 绑定已有员工；create：[{ key, kookId }] 新建员工并绑定；
 * customers：附带原顾客编号和更新时间的选中项。逐项按当前预览校验，在调用方的事务里写入，返回写入数量。
 */
export function applyMemberSync(db, plan, { bind = [], create = [], customers = [] }, now = Date.now()) {
  if (![bind, create, customers].every(Array.isArray)) fail(400, '同步内容格式错误')
  const staff = db.load('staff')
  const used = new Set()
  for (const { staffId, kookId } of bind) {
    const row = plan.staff.find((r) => r.staffId === staffId)
    if (!row || !['auto', 'choose'].includes(row.status)) fail(409, '员工绑定建议已变化，请重新读取成员')
    if (!row.candidates.some((c) => c.id === kookId)) fail(409, `「${row.name}」的 KOOK 账号不在候选里，请重新读取成员`)
    const owner = staff.find((s) => s.kookId === kookId)
    if (owner || used.has(kookId)) fail(409, `同一个 KOOK 账号不能绑定两名员工（${row.name}）`)
    used.add(kookId)
    staff.find((s) => s.id === staffId).kookId = kookId
  }
  const games = db.load('categories').map((c) => c.id)
  const made = new Set()
  for (const { key, kookId } of create) {
    const g = plan.newStaff.find((x) => x.key === key)
    if (!g || made.has(key)) fail(409, '新建员工的建议已变化，请重新读取成员')
    if (g.problem) fail(409, g.problem)
    const m = g.candidates.find((c) => c.id === kookId)
    if (!m) fail(409, `「${g.name}」的 KOOK 账号不在候选里，请重新读取成员`)
    if (staff.some((s) => s.kookId === kookId) || used.has(kookId)) fail(409, `同一个 KOOK 账号不能绑定两名员工（${g.name}）`)
    if (staff.some((s) => s.role === g.role && s.name === g.name)) fail(409, `系统里已有${g.roleText}「${g.name}」`)
    made.add(key)
    used.add(kookId)
    const note = `KOOK 原昵称：${m.nickname}；KOOK 身份：${m.tag}（KOOK 成员同步 ${day(now)}）`
    staff.push(newStaffRecord(staff, { name: g.name, role: g.role, rank: m.rank, note: Array.from(note).slice(0, 200).join(''), games, kookId, now }))
  }
  if (bind.length || create.length) db.save('staff', staff)

  const list = db.load('customers')
  let created = 0
  let updated = 0
  const selected = new Set()
  for (const input of customers) {
    const memberId = input?.kookId
    if (!memberId || selected.has(memberId)) fail(409, '请刷新成员预览后重新选择顾客')
    selected.add(memberId)
    const add = plan.customers.create.find((c) => c.id === memberId)
    const change = plan.customers.update.find((c) => c.id === memberId)
    const item = add || change
    if (!item) fail(409, '名册变更已变化，请重新读取成员')
    if (item.problem) fail(409, item.problem)
    if (input.userId !== (item.userId || '') || input.updatedAt !== (item.updatedAt ?? null)) {
      fail(409, '顾客资料已变化，请刷新预览后再应用')
    }
    if ((item.changes?.setId || item.changes?.relevel || item.namesake) && input.confirmed !== true) {
      fail(409, '请逐一核对同名顾客、KOOK 用户 ID 和历史 VIP 保底')
    }
    const fields = { kookName: item.nickname, kookTag: item.tag, vipFloor: item.vipFloor, kookId: item.id, updatedAt: now }
    if (add) {
      list.push({ id: nextCustomerId(list, db), ...fields, userId: '', note: '', source: 'KOOK 成员同步', createdAt: now })
      created += 1
    } else {
      const c = list.find((x) => x.id === change.customerId)
      if (!c) fail(409, '名册变更已变化，请重新读取成员')
      Object.assign(c, fields, { updatedAt: Math.max(c.updatedAt + 1, now) })
      updated += 1
    }
  }
  if (created || updated) {
    saveCustomers(db, list)
  }
  return { bound: bind.length, staffCreated: create.length, created, updated }
}
