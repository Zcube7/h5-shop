import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { boosterReportStats, EMPTY_BOOSTER_REPORT } from '../server/booster-report-stats.mjs'
import { orderRepository } from '../server/orders.mjs'
import { addEvent, blankOrder } from '../src/mock/orders.js'

let sql
beforeEach(() => {
  sql = new DatabaseSync(':memory:')
  sql.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'))
})
afterEach(() => sql.close())

const from = Date.parse('2026-12-20T00:00:00+08:00')
const to = Date.parse('2026-12-21T00:00:00+08:00')
const stats = (orders) => boosterReportStats(orders, from, to, sql)
const done = (userId, deliveredAt, fields) => blankOrder({
  userId, deliveredAt, goods: { deliverMode: 'service' }, boosterId: 'A', amount: 1000, ratio: 80, status: 'completed', ...fields,
})

it('按完成时间计入分成，兼容旧单人订单、双人奇数分、完成后售后中和退款冲销', () => {
  const rows = stats([
    done('u1', from, { boosterIds: ['A', 'B'], amount: 2501, ratio: 50 }),
    done('u2', to - 1, { status: 'refunding', refundFrom: 'completed' }),
    done('u3', from - 1),
    done('u4', to),
    done('u5', from, { status: 'refunded' }),
    done('u6', from, { status: 'refunding', refundFrom: 'serving' }),
    done('u7', from, { goods: { deliverMode: 'manual' } }),
  ])
  expect(rows.get('A')).toEqual({ ...EMPTY_BOOSTER_REPORT, completed: 2, income: 1426, teamOrders: 1, customers: 2 })
  expect(rows.get('B')).toEqual({ ...EMPTY_BOOSTER_REPORT, completed: 1, income: 625, teamOrders: 1, customers: 1 })
})

it('按打手和顾客账号去重，历史复购与本期内复购都计入，忽略未来、已退款和其他打手的历史单', () => {
  const rows = stats([
    done('new', to),
    done('twice', from + 10),
    done('twice', from + 5),
    done('twice', from),
    done('returning', from, { boosterIds: ['A', 'B'] }),
    done('new', from),
    done('returning', from - 1),
    done('new', from - 2, { status: 'refunded' }),
    done('new', from - 3, { boosterId: 'C' }),
  ])
  expect(rows.get('A')).toMatchObject({ completed: 5, customers: 3, returningCustomers: 2 })
  expect(rows.get('B')).toMatchObject({ completed: 1, customers: 1, returningCustomers: 0 })
  expect(rows.has('C')).toBe(false)
})

it('按本人每次接单事件计时，跨日取最近一轮派单，改派重置起点，不用最后一人接齐时间', () => {
  const order = done('u1', null, { status: 'dispatching' })
  const record = (kind, id, seconds) => addEvent(order, from + seconds * 1000, kind, { kind, by: { id } })
  record('dispatch', 'cs', -20)
  record('accept', 'A', 0)
  record('redispatch', 'cs', 30)
  record('accept', 'A', 35)
  record('accept', 'B', 59)
  record('giveup', 'B', 60)
  record('dispatch', 'cs', 70)
  record('decline', 'A', 75)
  record('decline', 'A', 86400)
  const rows = stats([order])
  expect(rows.get('A')).toEqual({ ...EMPTY_BOOSTER_REPORT, accepted: 2, avgAcceptSeconds: 13, declined: 1 })
  expect(rows.get('B')).toEqual({ ...EMPTY_BOOSTER_REPORT, accepted: 1, avgAcceptSeconds: 29, giveUps: 1 })
  expect(rows.has('cs')).toBe(false)
})

it('无派单起点或时间异常的接单记录只计次数，不伪造耗时', () => {
  const rows = stats([done('u1', from, {
    events: [
      { kind: 'accept', byId: 'A', at: from },
      { kind: 'dispatch', byId: 'cs', at: from + 100 },
      { kind: 'accept', byId: 'A', at: from + 20 },
      { kind: 'accept', at: from + 200 },
    ],
  })])
  expect(rows.get('A')).toMatchObject({ accepted: 2, avgAcceptSeconds: null })
  expect(rows.size).toBe(1)
})

it('用持久化报名和派单历史还原每轮结果，包括组队、改派、退回后再报、派前撤回和跨天', () => {
  sql.exec(`INSERT INTO users (id,doc,password_hash,recovery_hash) VALUES ('u','{"username":"u"}','x','x')`)
  for (const id of ['A', 'B', 'C', 'D']) {
    sql.prepare('INSERT INTO staff (id,doc) VALUES (?,?)').run(id, JSON.stringify({ username: id, role: 'booster' }))
  }
  const repo = orderRepository(sql)
  const order = done('u', null, {
    id: 'one', status: 'dispatching', contactType: 'qq', contact: 'q', gameId: 'g', boosterId: '',
  })
  function update(at, patch) {
    Object.assign(order, patch)
    repo.save([order], 'staff:cs', at)
  }
  const pair = { ids: ['A', 'B'], at: from - 100 }
  const solo = { ids: ['C'], at: from - 50 }
  update(from - 100, { hallEntries: [pair] })
  update(from - 50, { hallEntries: [pair, solo] })
  update(from, { status: 'assigned', dispatchedAt: from, boosterIds: ['A', 'B'] })
  update(from + 10, { dispatchedAt: from + 10, boosterIds: ['C'] })
  update(from + 20, { status: 'dispatching', boosterIds: [], hallEntries: [] })
  update(from + 30, { hallEntries: [{ ids: ['D'], at: from + 30 }] })
  update(from + 40, { hallEntries: [] })
  update(from + 50, { hallEntries: [{ ids: ['C'], at: from + 50 }] })
  update(from + 60, { status: 'assigned', dispatchedAt: from + 60, boosterIds: ['C', 'D'] })
  update(from + 70, { status: 'dispatching', boosterIds: [], hallEntries: [] })
  update(to - 1, { hallEntries: [{ ids: ['D'], at: to - 1 }] })
  const snapshot = () => stats(repo.load())
  expect(snapshot().has('D')).toBe(false)
  update(to, { status: 'assigned', dispatchedAt: to, boosterIds: ['D'] })
  const rows = snapshot()
  expect(rows.get('A')).toMatchObject({ applications: 1, wins: 1 })
  expect(rows.get('B')).toMatchObject({ applications: 1, wins: 1 })
  expect(rows.get('C')).toMatchObject({ applications: 2, wins: 1 })
  expect(rows.has('D')).toBe(false)
  const next = boosterReportStats(repo.load(), to, to + 1, sql)
  expect(next.get('D')).toMatchObject({ applications: 1, wins: 1 })
  expect(next.size).toBe(1)
  expect(boosterReportStats(repo.load(), from + 1, from + 15, sql).size).toBe(0)
})

it('同一毫秒内退回再报名，只认报名版本之后的派单', () => {
  sql.exec(`PRAGMA foreign_keys=OFF;
    INSERT INTO hall_applications(order_id, staff_id, group_id, applied_at)
      VALUES ('o1','new','o1/5/new',500);
    INSERT INTO order_assignments(order_id,staff_id,round,dispatched_at,accepted,share) VALUES
      ('o1','old',3,500,0,0),('o1','new',6,600,0,0);`)
  expect(boosterReportStats([], 500, 700, sql).get('new')).toMatchObject({ applications: 1, wins: 1 })
})
