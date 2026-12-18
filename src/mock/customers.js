// 顾客管理仅限管理员。顾客编号用 userId，名册行号仅在内部读写 KOOK 资料时使用。
import { nextCustomerId, readKookId, saveCustomers } from './identity.js'
import { ERR } from '../api/errors.js'
import { matchKookProfile } from '../utils/kookProfile.js'
import { VIP_NAMES } from '../constants/vip.js'
import { fail, paginate, textLen, toInt, trimStr } from './util.js'

export const MAX_VIP_FLOOR = 6

export function readFloor(value) {
  const n = toInt(value)
  if (!Number.isInteger(n) || n < 0 || n > MAX_VIP_FLOOR) fail(ERR.BAD_REQUEST, '等级需在 0 ~ 6 之间（0 为普通顾客）')
  return n
}

function readText(value, label, max, required = false) {
  const text = trimStr(value)
  if (required && !text) fail(ERR.BAD_REQUEST, `请填写${label}`)
  if (textLen(text) > max) fail(ERR.BAD_REQUEST, `${label}最多 ${max} 个字`)
  return text
}

export function customerRoutes(ctx) {
  const { now } = ctx

  function findCustomer(list, id) {
    const c = list.find((x) => x.id === toInt(id))
    if (!c) fail(ERR.NOT_FOUND, '名册里没有这位顾客')
    return c
  }

  function view(c, users) {
    const u = c.userId ? users.get(c.userId) : null
    return {
      id: c.id, kookName: c.kookName, kookTag: c.kookTag, vipFloor: c.vipFloor,
      vipName: c.vipFloor ? VIP_NAMES[c.vipFloor] : '普通', userId: c.userId || '', kookId: c.kookId || '',
      user: u ? { id: u.id, nickname: u.nickname } : null,
      note: c.note, source: c.source, createdAt: c.createdAt, updatedAt: c.updatedAt,
    }
  }
  const userMap = () => new Map(ctx.load('users').map((u) => [u.id, u]))

  function checkVersion(c, userId, updatedAt) {
    if (c.userId !== userId || c.updatedAt !== updatedAt) fail(ERR.STATE, '顾客资料已更新，请刷新后核对')
  }

  function availableBuyer(list, id) {
    const user = userMap().get(id)
    if (!user) fail(ERR.NOT_FOUND, '找不到这位顾客')
    if (list.some(x => x.userId === id)) fail(ERR.STATE, '该顾客已有 KOOK 档案，请直接编辑')
    return user
  }

  // 旧版关联操作只能处理误建的空档案。订单包含取消、退款单，不能只判断消费额。
  function requireEmpty(c) {
    const u = userMap().get(c.userId)
    if (!u?.managed || u.status !== 'active' || u.adminRemark || u.familyIds?.length || u.birthday || u.familyLockedAt ||
        u.phone || u.email || u.bio || u.avatar || ctx.load('orders').some(o => o.userId === c.userId)) {
      fail(ERR.STATE, '已有订单、个人资料或登录账号，不能删除或换绑。老顾客请在原档案开通商城')
    }
  }

  function discardEmpty(id) {
    if (ctx.real) ctx.discardManaged(id)
    else ctx.save('users', ctx.load('users').filter(u => u.id !== id))
  }

  return {
    'GET /admin/customers/list': (d) => {
      const users = userMap()
      const profiles = ctx.kookProfiles?.()
      const all = ctx.load('customers')
      const kw = trimStr(d.keyword).toLowerCase()
      const level = d.level === '' || d.level == null ? null : toInt(d.level)
      const rows = all
        .filter((c) => {
          if (d.kind === 'vip' && !c.vipFloor) return false
          if (d.kind === 'regular' && c.vipFloor) return false
          if (level !== null && c.vipFloor !== level) return false
          if (d.linked === 'yes' && !c.userId) return false
          if (d.linked === 'no' && c.userId) return false
          if (kw) {
            const u = c.userId ? users.get(c.userId) : null
            const fields = [c.kookName, c.kookTag, c.note, c.userId, u?.nickname, c.kookId]
            if (!fields.some(v => String(v || '').toLowerCase().includes(kw)) && !matchKookProfile(profiles?.get(c.kookId), kw)) return false
          }
          return true
        })
        .sort((a, b) => b.vipFloor - a.vipFloor || a.id - b.id)
      const res = paginate(rows, d.page, d.size, 100)
      return {
        ...res,
        list: res.list.map(c => ({ ...view(c, users), ...(ctx.real && { kookProfile: profiles?.get(c.kookId) || null }) })),
        summary: {
          total: all.length,
          vip: all.filter((c) => c.vipFloor > 0).length,
          linked: all.filter((c) => c.userId).length,
        },
      }
    },

    'POST /admin/customers/save': (d) => {
      const list = ctx.load('customers')
      const kookName = readText(d.kookName, 'KOOK 昵称', 32, true)
      const kookTag = readText(d.kookTag, 'KOOK 标签', 40)
      const note = readText(d.note, '备注', 200)
      const vipFloor = readFloor(d.vipFloor)
      const existing = d.id == null || d.id === '' ? null : findCustomer(list, d.id)
      if (existing) checkVersion(existing, d.userId, d.updatedAt)
      const kookId = readKookId(d.kookId === undefined ? existing?.kookId : d.kookId)
      if (!existing && !kookId && list.some(c => c.kookName === kookName)) {
        fail(ERR.STATE, '存在同名顾客，请先核对。不同顾客请提供 KOOK 用户 ID')
      }
      const sameKook = kookId && list.find((c) => c.kookId === kookId && c !== existing)
      if (sameKook) fail(ERR.STATE, `这个 KOOK 账号已关联名册「${sameKook.kookName}」`)
      const t = Math.max(now(), (existing?.updatedAt || 0) + 1)
      let c = existing
      if (c) Object.assign(c, { kookName, kookTag, kookId, note, vipFloor, updatedAt: t })
      else {
        const userId = trimStr(d.userId)
        if (userId) availableBuyer(list, userId)
        c = { id: nextCustomerId(list, ctx), kookName, kookTag, vipFloor, userId, kookId, note, source: '后台新增', createdAt: t, updatedAt: t }
        list.push(c)
      }
      saveCustomers(ctx, list)
      return view(c, userMap())
    },

    'POST /admin/customers/link': ({ id, userId, fromUserId, updatedAt }) => {
      const list = ctx.load('customers')
      const c = findCustomer(list, id)
      checkVersion(c, fromUserId, updatedAt)
      const target = trimStr(userId)
      if (!target) fail(ERR.STATE, '不能拆分顾客档案，请直接编辑 KOOK 资料')
      if (target === c.userId) return view(c, userMap())
      const buyer = availableBuyer(list, target)
      if (buyer.managed) fail(ERR.STATE, '请选择已注册的顾客')
      requireEmpty(c)
      const old = c.userId
      Object.assign(c, { userId: target, updatedAt: Math.max(now(), c.updatedAt + 1) })
      saveCustomers(ctx, list)
      discardEmpty(old)
      return view(c, userMap())
    },

    'POST /admin/customers/delete': ({ id, userId, updatedAt }) => {
      const list = ctx.load('customers')
      const c = findCustomer(list, id)
      checkVersion(c, userId, updatedAt)
      requireEmpty(c)
      ctx.save('customers', list.filter(x => x !== c))
      discardEmpty(c.userId)
      return { id: c.id }
    },
  }
}
