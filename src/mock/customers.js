// 顾客名册：从 KOOK 等渠道整理的顾客（昵称、标签、等级）。只有管理员能查看和修改。
// 买家本人在商城注册后，由管理员把名册和买家账号关联；关联后名册等级作为该买家商城 VIP 的保底。
// 名册是保底等级的唯一来源：关联、解除、改等级、删除后都按名册重算买家的 vipFloor。
import { ERR } from '../api/errors.js'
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

/** 按名册重算每位买家的保底等级，只保存有变化的。返回改动人数。 */
export function syncVipFloors(ctx, customers = ctx.load('customers')) {
  const floors = new Map(customers.filter((c) => c.userId).map((c) => [c.userId, c.vipFloor]))
  const users = ctx.load('users')
  let changed = 0
  for (const u of users) {
    const next = floors.get(u.id) || 0
    if ((u.vipFloor || 0) !== next) {
      u.vipFloor = next
      changed += 1
    }
  }
  if (changed) ctx.save('users', users)
  return changed
}

export const nextCustomerId = (list) => list.reduce((max, c) => Math.max(max, c.id), 0) + 1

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

  return {
    'GET /admin/customers/list': (d) => {
      const users = userMap()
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
            if (!fields.some((v) => String(v || '').toLowerCase().includes(kw))) return false
          }
          return true
        })
        .sort((a, b) => b.vipFloor - a.vipFloor || a.id - b.id)
      const res = paginate(rows, d.page, d.size, 100)
      return {
        ...res,
        list: res.list.map((c) => view(c, users)),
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
      const twin = list.find((c) => c.kookName === kookName && c !== existing)
      if (twin) fail(ERR.STATE, `名册里已有「${kookName}」`)
      const kookId = d.kookId === undefined ? (existing?.kookId || '') : trimStr(d.kookId)
      if (kookId && !/^\d{1,20}$/.test(kookId)) fail(ERR.BAD_REQUEST, 'KOOK 用户 ID 应为 1 ~ 20 位数字')
      const sameKook = kookId && list.find((c) => c.kookId === kookId && c !== existing)
      if (sameKook) fail(ERR.STATE, `这个 KOOK 账号已关联名册「${sameKook.kookName}」`)
      const t = now()
      let c = existing
      if (c) Object.assign(c, { kookName, kookTag, kookId, note, vipFloor, updatedAt: t })
      else {
        c = { id: nextCustomerId(list), kookName, kookTag, vipFloor, userId: '', kookId, note, source: '后台新增', createdAt: t, updatedAt: t }
        list.push(c)
      }
      ctx.save('customers', list)
      if (c.userId) syncVipFloors(ctx, list)
      return view(c, userMap())
    },

    // userId 为空表示解除关联。同一位买家只能关联一条名册。
    'POST /admin/customers/link': ({ id, userId }) => {
      const list = ctx.load('customers')
      const c = findCustomer(list, id)
      const target = trimStr(userId)
      if (target) {
        if (!userMap().has(target)) fail(ERR.NOT_FOUND, '找不到这位买家')
        const taken = list.find((x) => x.userId === target && x !== c)
        if (taken) fail(ERR.STATE, `这位买家已关联名册「${taken.kookName}」，请先解除`)
      }
      Object.assign(c, { userId: target, updatedAt: now() })
      ctx.save('customers', list)
      syncVipFloors(ctx, list)
      return view(c, userMap())
    },

    'POST /admin/customers/delete': ({ id }) => {
      const list = ctx.load('customers')
      const c = findCustomer(list, id)
      const rest = list.filter((x) => x !== c)
      ctx.save('customers', rest)
      if (c.userId) syncVipFloors(ctx, rest)
      return { id: c.id }
    },
  }
}
