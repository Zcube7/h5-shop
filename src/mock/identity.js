// 顾客的业务编号始终是 users.id。内部名册行号只用于维护 KOOK 资料。
import { AVATAR_COLORS } from '../constants/user.js'
import { fail, trimStr } from './util.js'

export function readKookId(value) {
  const id = trimStr(value)
  if (id && !/^[1-9]\d{0,19}$/.test(id)) fail(400, 'KOOK 用户 ID 应为 1～20 位数字，不能以 0 开头')
  return id
}

export function nextCustomerId(list, ctx) {
  return list.reduce((max, c) => Math.max(max, c.id), ctx?.customerCounters?.().roster || 0) + 1
}

// 订单和用户资料只按现有的 userId ↔ KOOK ID 关系读取，不靠昵称认人。
export function profilesByBuyer(ctx) {
  const profiles = ctx.kookProfiles?.()
  const result = new Map()
  if (!profiles?.size) return result
  for (const c of ctx.load('customers')) {
    const profile = profiles.get(c.kookId)
    if (profile && c.userId) result.set(c.userId, profile)
  }
  return result
}

export function saveCustomers(ctx, list) {
  const users = ctx.load('users')
  const ids = new Map(users.map(u => [u.id, u]))
  const usernames = new Set(users.map(u => String(u.username || '').toLowerCase()))
  let next = users.reduce((n, u) => Math.max(n, Number(u.id) || 0), ctx.customerCounters?.().buyer || 20000)
  let changed = false
  for (const c of list) {
    if (!c.userId) {
      const id = String(++next)
      let username = 'kook-' + c.id
      for (let i = 2; usernames.has(username); i++) username = 'kook-' + c.id + '-' + i
      const u = {
        id, username, nickname: c.kookName, avatarColor: AVATAR_COLORS[c.id % AVATAR_COLORS.length],
        phone: '', email: '', bio: '', status: 'active', adminRemark: '', joinedAt: c.createdAt,
        vipFloor: c.vipFloor, managed: true, rosterId: c.id,
      }
      users.push(u)
      ids.set(id, u)
      usernames.add(username)
      c.userId = id
      changed = true
    }
    const u = ids.get(c.userId)
    if (!u) fail(409, '顾客档案不存在，请核对后重试')
    if (u.managed && u.nickname !== c.kookName) {
      u.nickname = c.kookName
      changed = true
    }
    if ((u.vipFloor || 0) !== c.vipFloor) {
      u.vipFloor = c.vipFloor
      changed = true
    }
  }
  if (changed) ctx.save('users', users)
  ctx.save('customers', list)
}
