// 大厅报名与正式派单分开保存。仅客服视图展开报名人，打手接口只返回人数及本人/固排的状态。
import { ERR } from '../api/errors.js'
import { ORDER_STATUS as S } from '../constants/order.js'
import { preferredBoostersOf } from '../utils/orderBoosters.js'
import { boosterProfile } from './boosterProfiles.js'
import { assignedBoosterIds } from './dispatch.js'
import { partnerOf } from './partners.js'
import { publicImage } from './placeholder.js'
import { isBoosterActive } from './stats.js'
import { fail } from './util.js'

const PREFIX = '/admin/booster/hall'
export const HALL_ROUTE_ROLES = {
  [`GET ${PREFIX}`]: ['booster'],
  [`POST ${PREFIX}/apply`]: ['booster'],
  [`POST ${PREFIX}/withdraw`]: ['booster'],
  'POST /admin/orders/hall-size': ['admin', 'cs'],
}

const isService = (o) => o.goods?.deliverMode === 'service'
const open = (o) => isService(o) && o.status === S.DISPATCHING && (!o.offlineService || o.releasedAt != null)
const entries = (o) => o.hallEntries || []
const count = (o) => entries(o).reduce((n, entry) => n + entry.ids.length, 0)
const sizeOf = (o) => Math.max(preferredBoostersOf(o).length, o.hallSize || (o.goods.optionGroup === '单陪' ? 1 : 2))
const registration = (o, id) => entries(o).find((entry) => entry.ids.includes(id))

// KOOK 卡片与网页报名使用同一判断。
export const hallOpen = open
export const hallCapacity = sizeOf

export function hallStaffView(o, staff) {
  if (!open(o)) return {}
  return {
    hallSize: sizeOf(o),
    hallCount: count(o),
    hallGroups: entries(o).map(({ ids, at }) => ({
      at,
      members: ids.map((id) => {
        const person = staff.get(id)
        return { id, name: person?.name || '原打手', rank: person ? boosterProfile(person).rank : '' }
      }),
    })),
  }
}

// 解绑只撤销两人一起报的候选组，停用账号则撤销包含该账号的报名。
export function clearApplications(ctx, ids) {
  const orders = ctx.load('orders')
  let changed = false
  for (const order of orders) {
    if (!order.hallEntries?.length || !(open(order) || order.refundFrom === S.DISPATCHING)) continue
    const left = order.hallEntries.filter((e) => !ids.every((id) => e.ids.includes(id)))
    if (left.length !== order.hallEntries.length) {
      order.hallEntries = left
      changed = true
    }
  }
  if (changed) ctx.save('orders', orders)
}

function issue(person, order, active) {
  if (!person?.passwordHash || person.role !== 'booster' || person.status !== 'active') return '账号不可用'
  if (!person.online) return '正在休息'
  if (!person.games?.includes(order.goods.categoryId)) return '未开通此专区'
  if ((active.get(person.id) || 0) >= person.maxActive) return '手上订单已满'
  return ''
}

function context(ctx, me) {
  const orders = ctx.load('orders')
  const active = new Map()
  for (const order of orders) {
    if (!isBoosterActive(order)) continue
    for (const id of assignedBoosterIds(order)) active.set(id, (active.get(id) || 0) + 1)
  }
  const partner = partnerOf(ctx, me.id)
  const peer = partner && ctx.load('staff').find((s) => s.id === partner.id)
  return { orders, active, me, partner, peer }
}

function canPairReason(o, { active, peer }) {
  if (sizeOf(o) < 2) return '本单仅需一人'
  if (!peer) return '请先绑定固排'
  if (registration(o, peer.id)) return '固排已报名'
  const problem = issue(peer, o, active)
  return problem ? '固排' + problem : ''
}

function hallOrder(o, c, covers) {
  const { me, partner, active } = c
  const own = registration(o, me.id)
  const assignedToMe = assignedBoosterIds(o).includes(me.id)
  const { title, categoryId, optionLabel, optionGroup, unit } = o.goods
  return {
    id: o.id, status: o.status, offlineService: o.offlineService, paidAt: o.paidAt, releasedAt: o.releasedAt, quantity: o.quantity, amount: o.amount,
    ...(o.version != null && { version: o.version }),
    goods: { title, categoryId, optionLabel, optionGroup, unit, image: publicImage(o.goods.image || covers.get(o.goods.id)) },
    size: sizeOf(o), count: count(o), named: preferredBoostersOf(o).some((b) => b.id === me.id),
    mine: own ? (own.ids.length === 2 ? 'pair' : 'solo') : '',
    partnerJoined: !!(partner && registration(o, partner.id)), assignedToMe,
    blocked: !open(o) ? '报名已结束' : issue(me, o, active),
    pairBlocked: canPairReason(o, c),
  }
}

function getHall(ctx, me, orderId) {
  const c = context(ctx, me)
  const visible = c.orders.filter((o) => {
    if (!isService(o) || (orderId && o.id !== orderId)) return false
    if (open(o)) return true
    // 派单后仅保留本人的报名结果。旧链接不会暴露无关历史订单。
    return !!registration(o, me.id) || (orderId && assignedBoosterIds(o).includes(me.id))
  })
  const covers = visible.some((o) => !o.goods.image) ? new Map(ctx.load('goods').map((g) => [g.id, g.image])) : new Map()
  const orders = visible.map((o) => hallOrder(o, c, covers))
  orders.sort((a, b) => Number(b.named) - Number(a.named) || (b.paidAt || b.releasedAt) - (a.paidAt || a.releasedAt))
  return {
    me: { id: me.id, name: me.name, online: me.online, active: c.active.get(me.id) || 0, maxActive: me.maxActive, ...boosterProfile(me, ctx.kookProfiles?.()) },
    partner: c.partner, orders,
  }
}

function findOpen(orders, orderId) {
  const o = orders.find((row) => row.id === orderId && isService(row))
  if (!o) fail(ERR.NOT_FOUND, '该订单不存在')
  if (!open(o)) fail(ERR.STATE, '订单状态已更新，报名已结束')
  return o
}

export function hallRoutes(ctx) {
  return {
    [`GET ${PREFIX}`]: ({ orderId }, { me }) => getHall(ctx, me, orderId),
    [`POST ${PREFIX}/apply`]: ({ orderId, mode, partnerId }, { me }) => {
      if (!['solo', 'pair'].includes(mode) || (mode === 'solo' && partnerId)) fail(ERR.BAD_REQUEST, '请选择报名方式')
      const c = context(ctx, me)
      const o = findOpen(c.orders, orderId)
      if (registration(o, me.id)) fail(ERR.STATE, '你已报名此单')
      const problem = issue(me, o, c.active)
      if (problem) fail(ERR.STATE, problem)
      const ids = [me.id]
      if (mode === 'pair') {
        if (!c.peer || c.peer.id !== partnerId) fail(ERR.STATE, '固排关系已变化，请重新确认')
        const reason = canPairReason(o, c)
        if (reason) fail(ERR.STATE, reason)
        ids.push(c.peer.id)
      }
      o.hallEntries = [...entries(o), { ids, at: ctx.now() }]
      ctx.save('orders', c.orders)
      return true
    },
    [`POST ${PREFIX}/withdraw`]: ({ orderId }, { me }) => {
      const orders = ctx.load('orders')
      const o = findOpen(orders, orderId)
      const own = registration(o, me.id)
      if (!own) fail(ERR.STATE, '你未报名此单')
      o.hallEntries = entries(o).filter((entry) => entry !== own)
      ctx.save('orders', orders)
      return true
    },
    'POST /admin/orders/hall-size': ({ orderId, size }) => {
      if (![1, 2].includes(size)) fail(ERR.BAD_REQUEST, '需要人数只能为 1 或 2')
      const orders = ctx.load('orders')
      const o = findOpen(orders, orderId)
      if (preferredBoostersOf(o).length > size || entries(o).some((entry) => entry.ids.length > size)) {
        fail(ERR.STATE, '已有两名指定人选或固排组队报名')
      }
      o.hallSize = size
      ctx.save('orders', orders)
      return true
    },
  }
}
