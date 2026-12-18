import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createApi } from '../server/api.mjs'
import { openDatabase } from '../server/database.mjs'
import { createKookBot, KookError } from '../server/kook.mjs'
import { createReports } from '../server/kook-reports.mjs'
import { midnight, reportPeriod, requestedPeriod } from '../server/kook-report-card.mjs'
import { DEFAULT_PROFILE } from '../src/mock/demo.js'
import { blankOrder } from '../src/mock/orders.js'
import { DAY } from '../src/mock/util.js'

// 周日 24:00 也就是北京时间周一零点。所有网络请求都由本地替身接管。
const boundary = Date.parse('2026-12-20T16:00:00Z')
const log = { warn: vi.fn(), error: vi.fn() }
const enabled = {
  reportDailyEnabled: true, reportWeeklyEnabled: true, reportAdminDailyEnabled: true,
  reportAdminWeeklyEnabled: true, reportQueryEnabled: true,
}
const staff = (id, role, kookId, fields = {}) => ({
  id, username: id, name: '姓名' + id, role, kookId, passwordHash: 'test', status: 'active', ...fields,
})
const owner = staff('owner', 'admin', '101')
const player = staff('player', 'booster', '201')
const cs = staff('support', 'cs', '301')
const command = (content, id, fields) => ({
  channel_type: 'PERSON', type: 9, author_id: '201', target_id: '999', content, msg_id: id, ...fields,
})
let dir, db, api, reports, call
const save = (kook, me = owner) => api('POST', '/admin/settings', { kook }, { subject: () => me }).data.kook
const start = () => { reports = createReports({ db, call, log }) }
const advance = ms => vi.advanceTimersByTimeAsync(ms)
const sent = () => call.mock.calls.map(([path, body]) => {
  expect(path).toBe('/direct-message/create')
  expect(body.type).toBe(10)
  expect(JSON.parse(body.content)[0].type).toBe('card')
  return body
})

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout'] })
  vi.setSystemTime(boundary - 5000)
  dir = mkdtempSync(join(tmpdir(), 'kook-reports-'))
  db = openDatabase(dir)
  api = createApi(db)
  db.save('staff', [owner, player, cs])
  call = vi.fn(async () => ({ msg_id: 'sent' }))
  vi.clearAllMocks()
})
afterEach(() => {
  reports?.close()
  reports = null
  db.kook?.close()
  db.close()
  vi.useRealTimers()
  rmSync(dir, { recursive: true, force: true })
})

function seedOrders() {
  db.save('users', [{ ...DEFAULT_PROFILE, managed: true, username: 'secret-user' }])
  const o = (id, at, cents) => blankOrder({
    id, userId: DEFAULT_PROFILE.id, amount: cents, offlineService: true, status: 'completed',
    goods: { deliverMode: 'service' }, boosterId: player.id, ratio: 80, createdAt: at - 90000,
    dispatchedAt: at - 60000, firstStartedAt: at - 10000, deliveredAt: at,
    contactType: 'kook', contact: 'secret-contact', gameId: 'secret-game', adminRemark: 'secret-note',
    events: [{ kind: 'dispatch', at: at - 60000, byId: cs.id }, { kind: 'accept', at: at - 18000, byId: player.id }],
  })
  db.save('orders', [o('secret-1', boundary - 60000, 12345), o('secret-2', boundary - 2 * DAY, 100000)])
}

it('跨年和周界遵循 UTC+8，查询当前周期仅统计至查询时刻', () => {
  const end = Date.parse('2027-01-03T16:00:00Z')
  expect(midnight(end - 1)).toBe(end - DAY)
  expect(reportPeriod('weekly', end)).toMatchObject({ from: end - 7 * DAY, to: end, label: '2026-12-28 至 2027-01-03' })
  expect(requestedPeriod('今日战报', end)).toMatchObject({ from: end, to: end + 1 })
  expect(requestedPeriod('昨日战报', end).label).toBe('2027-01-03')
  expect(requestedPeriod('本周战报', end - 1).from).toBe(end - 7 * DAY)
  expect(requestedPeriod('上周战报', end + DAY).to).toBe(end)
})

it('默认不发送，只有管理员能改设置，保存其他设置不会重置启用时间，重启也不倒发', async () => {
  start()
  await advance(5000)
  expect(reports.status().latest).toHaveLength(0)
  expect(() => save(enabled, player)).toThrow(/权限/)
  expect(() => save(enabled, cs)).toThrow(/权限/)
  expect(() => save({ reportDailyEnabled: 'true' })).toThrow(/布尔/)
  const k = save({ ...enabled, reportDailySince: 1 })
  expect(k.reportDailySince).toBe(boundary)
  await advance(1000)
  expect(save({ mentionAll: false, reportDailyEnabled: true }).reportDailySince).toBe(boundary)
  reports.close()
  start()
  await advance(5000)
  expect(sent()).toEqual([])
})

it('周日结束发送两种日报和两种周报，分角色逐一私信，含零单，截止日、汇总和内容互相隔离', async () => {
  db.save('staff', [
    staff('second','admin','102'), staff('idle','booster','202'), staff('noid','booster',''),
    staff('disabled','booster','203',{ status: 'disabled' }), staff('noLogin','booster','204',{ passwordHash: null }),
    staff('reset','admin','103',{ mustChangePassword: true }), staff('temporary','booster','205',{ mustChangePassword: true }),
  ])
  seedOrders()
  save(enabled)
  start()
  await advance(4999)
  expect(sent()).toEqual([])
  await advance(1)
  expect(sent()).toHaveLength(1)
  await advance(9000)
  const messages = sent()
  expect(messages).toHaveLength(8)
  const cards = id => messages.filter(m => m.target_id === id).map(m => m.content)
  for (const id of ['101', '102']) {
    const [day, week] = cards(id)
    expect(day).toContain('经营日报')
    expect(day).toContain('¥ 123.45')
    expect(day).toContain('首单新客 0 人')
    expect(day).toContain('平均 30 秒')
    expect(week).toContain('经营周报')
    expect(week).toContain('¥ 1,123.45')
    expect(week).toContain('首单新客 1 人')
    expect(week).not.toContain('预计收入')
  }
  expect(cards('201')[0]).toContain('个人日报')
  expect(cards('201')[0]).toContain('¥ 98.76')
  expect(cards('201')[0]).toContain('42 秒')
  expect(cards('201')[1]).toContain('个人周报')
  expect(cards('201')[1]).toContain('¥ 898.76')
  expect(cards('201')[1]).toContain('2026-12-14 至 2026-12-20')
  expect(cards('202')[0]).toContain('¥ 0.00')
  expect(cards('202')[1]).toContain('暂无有效报名')
  expect([...cards('201'), ...cards('202')].join()).not.toMatch(/成交额|经营情况|好评率/)
  expect(JSON.stringify(messages)).not.toMatch(/secret|姓名|游戏ID|频道/)
  expect(reports.status()).toMatchObject({ eligible: 2, adminEligible: 2 })
  expect(reports.status().latest.every(row => row.sent === 2 && !row.pending)).toBe(true)
  expect(log.error).not.toHaveBeenCalled()
  reports.close()
  db.close()
  db = openDatabase(dir)
  start()
  await advance(5000)
  expect(sent()).toHaveLength(8)
})

it('工作日没有周报，错过零点在当天恢复后补发，不追赶更早的日期', async () => {
  save(enabled)
  vi.setSystemTime(boundary + 2 * DAY + 60000)
  start()
  await advance(5000)
  expect(sent().map(m => m.target_id)).toEqual(['101', '201'])
  expect(sent()[0].content).toContain('2026-12-22')
})

it('排队后重新检查角色、开关、密码和绑定，不能向旧绑定、替代账号或已降权管理员泄露数据', async () => {
  db.save('staff', [staff('extra','admin','102'), staff('other','booster','202')])
  save(enabled)
  start()
  await advance(5000)
  expect(sent()[0].target_id).toBe('101')
  db.save('staff', [staff('extra','cs','102'), { ...owner, mustChangePassword: true }, { ...player, kookId: '888' }])
  save({ reportWeeklyEnabled: false })
  await advance(9000)
  expect(sent().map(m => m.target_id)).toEqual(['101', '202'])
  expect(reports.status().latest.reduce((sum, r) => sum + r.skipped, 0)).toBe(6)
})

it('被限流整批等待，拒收不连累下一个人，关闭后不会继续派发', async () => {
  save(enabled)
  call.mockRejectedValueOnce(new KookError('限流', { retryAt: boundary + 5000 }))
    .mockRejectedValueOnce(new KookError('拒收', { status: 403, auth: true }))
  start()
  await advance(9999)
  expect(sent()).toHaveLength(1)
  await advance(1)
  expect(sent()).toHaveLength(2)
  await advance(1000)
  expect(reports.status().latest.find(r => r.kind === 'adminDaily').failed).toBe(1)
  expect(sent()).toHaveLength(3)
  reports.close()
  await advance(5000)
  expect(sent()).toHaveLength(3)
  start()
  await advance(4000)
  expect(sent()).toHaveLength(5)
})

it('机器人令牌失效暂停整批，未知送达状态重启后不重发', async () => {
  save(enabled)
  call.mockRejectedValueOnce(new KookError('失效', { code: 40101, auth: true }))
  start()
  await advance(30000)
  expect(sent()).toHaveLength(1)
  expect(reports.status().latest.every(r => r.pending === 1)).toBe(true)
  reports.close()
  db.sql.exec("UPDATE kook_report_jobs SET status='sending' WHERE kind='adminDaily'")
  start()
  await advance(300000)
  expect(sent()).toHaveLength(4)
  expect(reports.status().latest.find(r => r.kind === 'adminDaily').failed).toBe(1)
})

it('接入同一个机器人网关，只接受本人私信精确口令，去重并忽略群聊、冒名、未授权及机器人', async () => {
  const sockets = []
  class WebSocket {
    constructor() { sockets.push(this) }
    close() {}
  }
  const fetch = async (url, opts) => {
    if (url.includes('/gateway/index')) return Response.json({ code: 0, data: { url: 'wss://example.test/gateway' } })
    const data = await call(new URL(url).pathname.replace('/api/v3', ''), JSON.parse(opts.body))
    return Response.json({ code: 0, data })
  }
  seedOrders()
  db.kook = createKookBot({ db, api, fetch, WebSocket, env: { SHOP_KOOK_TOKEN: 'test-token-123' }, log })
  await advance(1)
  const send = d => sockets[0].onmessage({ data: JSON.stringify({ s: 0, d }) })
  send(command('今日战报', 'off'))
  save({ reportQueryEnabled: true })
  send(command('今日战报', 'group', { channel_type: 'GROUP' }))
  send(command('今日战报', 'bot', { extra: { author: { bot: true } } }))
  send(command('今日战报', 'forged', { extra: { author: { id: '301' } } }))
  send(command('今日战报', 'cs', { author_id: '301' }))
  send(command('今日战报', 'admin', { author_id: '101' }))
  send(command('其他私信', 'other'))
  send(command('今日战报 201', 'arg'))
  expect(sent()).toEqual([])
  for (const text of ['今日战报','昨日战报','本周战报','上周战报']) {
    const msg = command(text, 'm-' + call.mock.calls.length, { type: 1 })
    send(msg)
    send(msg)
  }
  await advance(1)
  expect(sent().map(m => m.target_id)).toEqual(['201','201','201','201'])
  expect(sent()[0].content).toContain('¥ 98.76')
  expect(sent()[2].content).toContain('¥ 898.76')
  expect(sent()[0].reply_msg_id).toBe('m-0')
  expect(db.sql.prepare('SELECT count(*) AS n FROM kook_clicks').get().n).toBe(4)
  db.save('staff', [{ ...player, status: 'disabled' }])
  send(command('今日战报', 'disabled'))
  expect(sent()).toHaveLength(4)
  expect(log.warn).not.toHaveBeenCalled()
})
