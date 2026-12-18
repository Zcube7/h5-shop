import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { orderRepository } from '../server/orders.mjs'
import { shopReportStats } from '../server/shop-report-stats.mjs'
import { blankOrder } from '../src/mock/orders.js'
import { dashboardSummary } from '../src/mock/stats.js'
import { DAY, dayStart } from '../src/mock/util.js'

const from = Date.parse('2026-12-20T00:00:00+08:00')
const to = from + DAY
const service = (userId, firstStartedAt, fields) => blankOrder({
  userId, firstStartedAt, offlineService: true, status: 'serving', amount: 1000,
  goods: { id: 'g1', deliverMode: 'service' }, boosterId: 'A', ...fields,
})

let sql
beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'))
})
afterEach(() => sql.close())
const stats = (orders) => shopReportStats(orders, from, to, sql)

it('成交、退款与后台经营概览同口径，退款另列，双人完单只算一次，重开服务不再计成交', () => {
  const start = dayStart(from)
  const orders = [
    service('a', start, { status: 'completed', deliveredAt: start + 300, boosterIds: ['A', 'B'] }),
    service('a', start - 100, { startedAt: start + 5, status: 'refunding', refundFrom: 'completed', deliveredAt: start + 600 }),
    service('b', start + 3, { status: 'refunded', deliveredAt: start + 10, refundedAt: start + 20 }),
    service('c', start - DAY, { status: 'refunded', refundedAt: start, amount: 56 }),
    service('d', null, { status: 'dispatching' }),
    service('e', null, { offlineService: false, paidAt: start + 80, goods: { id: 'g2', deliverMode: 'manual' }, amount: 99 }),
  ]
  const dashboard = dashboardSummary({ orders, users: [], goods: [], cards: [], settings: {}, now: start + 1000, days: 1 })
  const r = shopReportStats(orders, start, dayStart(start, 1), sql)
  expect(r).toMatchObject({ gmv: 2099, refundAmount: 1056, paidOrders: 3, validOrders: 2, completed: 2 })
  expect(r.gmv).toBe(dashboard.today.gmv)
  expect(r.refundAmount).toBe(dashboard.today.refundAmount)
  expect(r.paidOrders).toBe(dashboard.today.paidOrders)
  expect(r.completed).toBe(dashboard.team.doneToday)
})

it('新客按首笔有效成交去重，历史退款、未开工、同日复购和周内复购不多计', () => {
  const orders = [
    service('a', to - 1), service('a', from), service('a', from - 1, { status: 'refunded', refundedAt: from - 1 }),
    service('b', from), service('b', from - 1000),
    service('c', to), service('c', null, { status: 'cancelled' }),
    service('d', from, { status: 'refunded', refundedAt: to }),
    service('e', from), service('e', from + DAY), service('f', from + 7 * DAY),
  ]
  expect(stats(orders)).toMatchObject({ paidOrders: 5, validOrders: 4, newCustomers: 2, refundAmount: 0 })
  expect(shopReportStats(orders, from, from + 7 * DAY, sql)).toMatchObject({ newCustomers: 3, refundAmount: 1000 })
})

it('平均与最长耗时按首次派单日统计，从建单计时。接单按本人操作去重，改派、退回和跨日不重复算', () => {
  const event = (kind, at, byId = 'cs') => ({ kind, at, byId })
  const orders = [
    service('a', null, { status: 'dispatching', createdAt: from - 11000, events: [
      event('dispatch', from), event('accept', from, 'A'), event('giveup', from + 50, 'A'),
      event('dispatch', from + 30000), event('accept', from + 31000, 'A'), event('giveup', from + 40000, 'A'),
    ] }),
    service('b', null, { status: 'assigned', createdAt: from, dispatchedAt: from + 90000, events: [
      event('dispatch', from + 4000), event('redispatch', from + 90000), event('accept', from + 99999, 'B'),
    ] }),
    service('c', null, { createdAt: from - 90000, events: [
      event('dispatch', from - 1), event('accept', from - 1, 'C'), event('redispatch', from + 3000),
    ] }),
    service('d', null, { createdAt: from, events: [event('dispatch', to), event('accept', to, 'D')] }),
    service('e', null, { createdAt: from + 5, events: [event('dispatch', from), event('decline', from, 'E')] }),
  ]
  expect(stats(orders)).toMatchObject({ activeBoosters: 2, avgDispatchSeconds: 8, maxDispatchSeconds: 11 })
  expect(stats([])).toMatchObject({ activeBoosters: 0, avgDispatchSeconds: null, maxDispatchSeconds: null })
})

it('售后按申请记录去重，保留撤销与跨日再申请。待办取生成时的全店快照', () => {
  sql.exec(`INSERT INTO users (id,doc,password_hash,recovery_hash) VALUES ('u','{"username":"u"}','x','x')`)
  const repo = orderRepository(sql)
  const order = service('u', from - DAY, { id: 'o', boosterId: '', contactType: 'qq', contact: 'q', gameId: 'g' })
  const update = (at, status) => {
    order.status = status
    if (status === 'refunding') order.refundRequestedAt = at
    repo.save([order], 'buyer:u', at)
  }
  update(from, 'refunding')
  update(from + 1, 'serving')
  update(from + 2, 'refunding')
  update(from + 3, 'serving')
  update(to, 'refunding')
  const orders = [
    ...repo.load(),
    ...['confirming', 'confirming', 'dispatching', 'awaitingStart'].map(status => service('v', null, { status })),
  ]
  expect(stats(orders)).toMatchObject({
    aftersales: 1, pendingReports: 2, pendingAftersales: 1, pendingDispatch: 1, pendingStart: 1,
  })
  expect(shopReportStats(orders, to, to + DAY, sql).aftersales).toBe(1)
  expect(shopReportStats(orders, from - DAY, from, sql)).toMatchObject({ aftersales: 0, pendingAftersales: 1 })
})
