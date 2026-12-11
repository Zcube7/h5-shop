// 陪玩服务的工作台：客服派单台、打手工作台，以及派单 / 撤回 / 确认 / 驳回 / 改分成、接单 / 拒单 / 报单 / 退单。
import { ERR } from '../api/errors.js'
import { BOOSTER_ACTIVE_STATUSES, ORDER_STATUS as S } from '../constants/order.js'
import { EMPTY_PERF, isBoosterActive, staffPerformance } from './stats.js'
import { gameCategories } from './staff.js'
import { boosterOrderView, boosterStage, staffOrderView, viewContext } from './views.js'
import { DAY, fail, monthStart } from './util.js'

const STAFF = ['admin', 'cs']
const BOOSTER = ['booster']

// 没写在这里的默认只有管理员能用（比如改分成）
export const WORK_ROUTE_ROLES = {
  'GET /admin/workbench/cs': STAFF,
  'POST /admin/orders/dispatch': STAFF,
  'POST /admin/orders/withdraw': STAFF,
  'POST /admin/orders/confirm': STAFF,
  'POST /admin/orders/reject-report': STAFF,
  'GET /admin/booster/workbench': BOOSTER,
  'GET /admin/booster/orders': BOOSTER,
  'GET /admin/booster/order': BOOSTER,
  'POST /admin/booster/accept': BOOSTER,
  'POST /admin/booster/decline': BOOSTER,
  'POST /admin/booster/report': BOOSTER,
  'POST /admin/booster/give-up': BOOSTER,
}

const BOARD = [S.DISPATCHING, S.ASSIGNED, S.SERVING, S.CONFIRMING]
const truthy = (v) => v === true || v === 'true' || v === '1' || v === 1

/** 'YYYY-MM' → [这个月 1 号 0 点, 下个月 1 号 0 点)；读不出来就用 now 所在的月 */
function monthRange(month, now) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(month || ''))
  const from = m ? new Date(Number(m[1]), Number(m[2]) - 1, 1).getTime() : monthStart(now)
  const d = new Date(from)
  return { from, to: new Date(d.getFullYear(), d.getMonth() + 1, 1).getTime(), key: `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}` }
}

export function workRoutes(ctx, svc) {
  const { now } = ctx

  function staffDetail(id, me) {
    const o = ctx.load('orders').find((x) => x.id === id)
    if (!o) fail(ERR.NOT_FOUND, '订单不存在')
    return staffOrderView(o, viewContext(ctx, me), true)
  }

  function boosterDetail(id, me) {
    const o = ctx.load('orders').find((x) => x.id === id && x.boosterId === me.id)
    if (!o) fail(ERR.NOT_FOUND, '订单不存在')
    return boosterOrderView(o, viewContext(ctx, me), true)
  }

  /** 派单用的打手列表：在线的、手上单少的、擅长这单游戏的排前面 */
  function boosterPanel() {
    const orders = ctx.load('orders')
    const perf = staffPerformance(orders, now() - 30 * DAY)
    const games = new Map(gameCategories(ctx).map((c) => [c.id, c.name]))
    return ctx
      .load('staff')
      .filter((s) => s.role === 'booster' && s.status === 'active')
      .map((s) => {
        const p = perf.get(s.id) || EMPTY_PERF
        return {
          id: s.id,
          name: s.name,
          online: s.online,
          maxActive: s.maxActive,
          active: p.active,
          done30: p.done,
          games: s.games,
          gameNames: s.games.map((id) => games.get(id)).filter(Boolean),
        }
      })
      .sort((a, b) => Number(b.online) - Number(a.online) || a.active / a.maxActive - b.active / b.maxActive || a.id.localeCompare(b.id))
  }

  return {
    // ===== 客服派单台 =====
    // mine = true：待接单 / 进行中 / 待确认只看我负责的（待派单还没人负责，都显示）
    'GET /admin/workbench/cs': ({ mine }, meta) => {
      const c = viewContext(ctx, meta.me)
      const orders = ctx.load('orders')
      const onlyMine = truthy(mine)
      const counts = { dispatching: 0, assigned: 0, serving: 0, confirming: 0, refunding: 0, delivering: 0 }
      const columns = Object.fromEntries(BOARD.map((s) => [s, []]))
      for (const o of orders) {
        if (o.status in counts) counts[o.status] += 1
        if (!BOARD.includes(o.status)) continue
        if (onlyMine && o.status !== S.DISPATCHING && o.csId !== meta.me.id) continue
        columns[o.status].push(o)
      }
      // 等得最久的在上面
      const wait = (o) => o.stateAt ?? o.paidAt ?? o.createdAt
      for (const s of BOARD) columns[s] = columns[s].sort((a, b) => wait(a) - wait(b)).map((o) => staffOrderView(o, c))
      return { counts, columns, boosters: boosterPanel(), serverNow: now() }
    },

    'POST /admin/orders/dispatch': ({ orderId, boosterId, note }, meta) => staffDetail(svc.dispatch(orderId, meta.me, { boosterId, note }).id, meta.me),
    'POST /admin/orders/withdraw': ({ orderId, reason }, meta) => staffDetail(svc.withdraw(orderId, meta.me, reason).id, meta.me),
    'POST /admin/orders/confirm': ({ orderId }, meta) => staffDetail(svc.confirm(orderId, meta.me).id, meta.me),
    'POST /admin/orders/reject-report': ({ orderId, reason }, meta) => staffDetail(svc.rejectReport(orderId, meta.me, reason).id, meta.me),
    'POST /admin/orders/split': ({ orderId, orderType, ratio }, meta) => staffDetail(svc.setSplit(orderId, meta.me, { orderType, ratio }).id, meta.me),

    // ===== 打手工作台 =====
    // 四个页签：待接单 / 进行中 / 待确认 / 已完成（近 30 天完成的，含之后退款的）
    'GET /admin/booster/workbench': (d, meta) => {
      const me = meta.me
      const c = viewContext(ctx, me)
      const t = now()
      const mine = ctx.load('orders').filter((o) => o.boosterId === me.id)
      const month = staffPerformance(mine, monthStart(t)).get(me.id) || EMPTY_PERF
      const tabs = { assigned: [], serving: [], confirming: [], completed: [] }
      for (const o of mine) {
        const stage = boosterStage(o)
        if (BOOSTER_ACTIVE_STATUSES.includes(stage)) tabs[stage].push(o)
        else if (o.deliveredAt && o.deliveredAt >= t - 30 * DAY && (stage === S.COMPLETED || o.status === S.REFUNDED)) tabs.completed.push(o)
      }
      const wait = (o) => o.stateAt ?? o.dispatchedAt ?? 0
      for (const k of ['assigned', 'serving', 'confirming']) tabs[k].sort((a, b) => wait(a) - wait(b))
      tabs.completed.sort((a, b) => b.deliveredAt - a.deliveredAt)
      return {
        me: { name: me.name, online: me.online, maxActive: me.maxActive, active: mine.filter(isBoosterActive).length },
        month: { done: month.done, income: month.income },
        tabs: Object.fromEntries(Object.entries(tabs).map(([k, list]) => [k, list.map((o) => boosterOrderView(o, c))])),
        serverNow: t,
      }
    },

    // 按月看我的单：按完成时间（还没完成的按派单时间）归到月份
    'GET /admin/booster/orders': ({ month }, meta) => {
      const me = meta.me
      const t = now()
      const { from, to, key } = monthRange(month, t)
      const c = viewContext(ctx, me)
      const at = (o) => o.deliveredAt || o.dispatchedAt || o.paidAt || 0
      const mine = ctx
        .load('orders')
        .filter((o) => o.boosterId === me.id && at(o) >= from && at(o) < to)
        .sort((a, b) => at(b) - at(a))
      const perf = staffPerformance(mine, from, to).get(me.id) || EMPTY_PERF
      const months = Array.from({ length: 6 }, (_, i) => monthRange(null, monthStart(t, -i)).key)
      return { month: key, months, done: perf.done, income: perf.income, list: mine.map((o) => boosterOrderView(o, c)), serverNow: t }
    },

    'GET /admin/booster/order': ({ id }, meta) => boosterDetail(id, meta.me),
    'POST /admin/booster/accept': ({ orderId }, meta) => boosterDetail(svc.accept(orderId, meta.me).id, meta.me),
    // 拒单、退单后单子就不归我了，只返回 true
    'POST /admin/booster/decline': ({ orderId, reason }, meta) => {
      svc.decline(orderId, meta.me, reason)
      return true
    },
    'POST /admin/booster/report': ({ orderId, text, images }, meta) => boosterDetail(svc.report(orderId, meta.me, { text, images }).id, meta.me),
    'POST /admin/booster/give-up': ({ orderId, reason }, meta) => {
      svc.giveUp(orderId, meta.me, reason)
      return true
    },
  }
}
