// KOOK 服务器看板：成员名单采集、进退服事件、日活、回流、在线采样和看板数据。
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, SCHEMA_VERSION } from '../server/database.mjs'
import { createKookStats, dayOf, resolveGuildId } from '../server/kook-stats.mjs'
import { kookRoutes } from '../server/kook.mjs'
import { labelOf } from '../server/audit-labels.mjs'

const DAY = 86400e3
const G = '3001'
const T0 = Date.parse('2026-12-18T12:00:00+08:00')
const quiet = { warn() {}, error() {}, info() {} }
let root, db

beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-kook-stats-'))
  db = openDatabase(root)
})
afterEach(() => {
  db?.sql.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

const member = (id, { joined = T0 - 100 * DAY, active = T0 - 3600e3, online = false, bot = false } = {}) =>
  ({ id: String(id), username: 'u' + id, nickname: '成员' + id, identify_num: '0001', joined_at: joined, active_time: active, online, bot, roles: [] })

// 假 KOOK：成员名单可随时替换，在线人数取 online_count。
function fakeKook(initial = []) {
  let members = initial
  let onlineCount = 0
  const get = async (path, q = {}) => {
    if (path === '/guild/list') return { items: [{ id: G, name: '测试服' }] }
    if (path === '/guild/view') return { id: G, name: '测试服', roles: [] }
    if (path === '/channel/view') return { guild_id: G }
    if (path === '/guild/user-list') {
      const size = Number(q.page_size), page = Number(q.page)
      return {
        items: members.slice((page - 1) * size, page * size), meta: { page, page_total: Math.max(1, Math.ceil(members.length / size)) },
        user_count: members.length, online_count: onlineCount,
      }
    }
    throw new Error('未模拟的接口 ' + path)
  }
  return { call: { get }, set: (list) => { members = list }, setOnline: (n) => { onlineCount = n } }
}

function setup(initial) {
  const kook = fakeKook(initial)
  let clock = T0
  const stats = createKookStats({ db, call: kook.call, now: () => clock, log: quiet })
  return { kook, stats, tick: (ms) => { clock += ms }, at: () => clock }
}

const events = (type) => db.sql.prepare('SELECT user_id,source,note,day FROM kook_member_events WHERE type=? ORDER BY id').all(type)

describe('KOOK 看板采集', () => {
  it('数据库升级到 v10，有看板的四张表', () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(10)
    const tables = db.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'kook_%'").all().map((r) => r.name)
    expect(tables).toEqual(expect.arrayContaining(['kook_member_events', 'kook_member_activity', 'kook_daily_active', 'kook_guild_samples']))
  })

  it('按北京时间算天', () => {
    expect(dayOf(Date.parse('2026-12-18T23:59:00+08:00'))).toBe('2026-12-18')
    expect(dayOf(Date.parse('2026-12-19T00:01:00+08:00'))).toBe('2026-12-19')
  })

  it('服务器按设置、派单频道、第一个服务器的顺序选', async () => {
    const { kook } = setup([])
    expect(await resolveGuildId(kook.call, { guildId: G })).toBe(G)
    expect(await resolveGuildId(kook.call, { guildId: '999' })).toBe(G)
    expect(await resolveGuildId(kook.call, { boosterChannelId: '5' })).toBe(G)
  })

  it('首次启用：补记近 30 天入服的人，只把今天活跃的人算进日活，不算回流和退出', async () => {
    const { stats, kook } = setup([
      member(1, { joined: T0 - 2 * DAY, active: T0 - 600e3, online: true }),
      member(2, { joined: T0 - 40 * DAY, active: T0 - 3 * DAY }),
      member(3, { joined: T0 - 5 * DAY, active: T0 - 20 * DAY }),
      member(9, { bot: true, online: true }),
    ])
    kook.setOnline(7)
    await stats.sync()
    expect(stats.state.lastError).toBe('')
    expect(events('join').map((e) => e.user_id).sort()).toEqual(['1', '3'])
    expect(events('join').every((e) => e.source === 'list')).toBe(true)
    expect(events('exit')).toEqual([])
    expect(events('return')).toEqual([])
    expect(db.sql.prepare('SELECT day,user_id FROM kook_daily_active').all()).toEqual([{ day: '2026-12-18', user_id: '1' }])
    expect(db.sql.prepare('SELECT members,online,online_members FROM kook_guild_samples').get()).toEqual({ members: 4, online: 7, online_members: 1 })
  })

  it('之后的采集：补记漏掉的新进和退出，7 天没活跃又活跃算回流，日活按天去重', async () => {
    const { stats, kook, tick } = setup([member(1), member(2, { active: T0 - 10 * DAY }), member(3), member(4), member(5), member(6)])
    await stats.sync()
    tick(10 * 60e3)
    // 2 号回来了；6 号不见了（没收到退服事件）；7 号新进（没收到进服事件）。
    kook.set([member(1), member(2, { active: T0 + 5 * 60e3 }), member(3), member(4), member(5), member(7, { joined: T0 + 60e3, active: T0 + 60e3 })])
    await stats.sync()
    expect(events('return')).toEqual([{ user_id: '2', source: 'list', note: 'idle', day: '2026-12-18' }])
    expect(events('exit')).toEqual([{ user_id: '6', source: 'list', note: '', day: '2026-12-18' }])
    expect(events('join').map((e) => e.user_id)).toContain('7')
    tick(10 * 60e3)
    await stats.sync()
    expect(events('return')).toHaveLength(1)
    expect(events('exit')).toHaveLength(1)
    const active = db.sql.prepare("SELECT count(*) n FROM kook_daily_active WHERE user_id='2'").get().n
    expect(active).toBe(1)
  })

  it('名单明显不完整时不补记退出，免得误判', async () => {
    const list = Array.from({ length: 100 }, (_, i) => member(i + 1))
    const { stats, kook, tick } = setup(list)
    await stats.sync()
    tick(10 * 60e3)
    kook.set(list.slice(0, 60))
    await stats.sync()
    expect(events('exit')).toEqual([])
  })

  it('网关事件：进服记新进，退出后再进记回流，下次采集不重复补记', async () => {
    const { stats, tick, at } = setup([member(1)])
    await stats.sync()
    stats.onJoin({ target_id: G, extra: { type: 'joined_guild', body: { user_id: '8', joined_at: at() } } })
    stats.onJoin({ target_id: G, extra: { type: 'joined_guild', body: { user_id: '8', joined_at: at() } } })
    tick(60e3)
    stats.onExit({ target_id: G, extra: { type: 'exited_guild', body: { user_id: '8', exited_at: at() } } })
    tick(60e3)
    stats.onJoin({ target_id: G, extra: { type: 'joined_guild', body: { user_id: '8', joined_at: at() } } })
    expect(events('join').filter((e) => e.user_id === '8').map((e) => e.source)).toEqual(['event', 'event'])
    expect(events('exit').map((e) => [e.user_id, e.source])).toEqual([['8', 'event']])
    expect(events('return')).toEqual([{ user_id: '8', source: 'event', note: 'rejoin', day: '2026-12-18' }])
    // 不合法的事件忽略
    stats.onJoin({ target_id: 'x', extra: { body: { user_id: '8' } } })
    stats.onExit({ target_id: G, extra: { body: {} } })
    expect(events('join')).toHaveLength(2)
  })

  it('首次拉取前已有进退服事件仍按首次采集补齐，过期名单不恢复已退成员', async () => {
    const { stats, tick, at } = setup([member(1), member(2, { joined: T0 - DAY }), member(8, { joined: T0 })])
    stats.onJoin({ target_id: G, extra: { body: { user_id: '8', joined_at: at() } } })
    tick(2000)
    stats.onExit({ target_id: G, extra: { body: { user_id: '8', exited_at: at() } } })
    await stats.sync()
    expect(events('join').map(e => e.user_id)).toEqual(['8', '2'])
    expect(stats.dashboard().recentJoins[0]).toMatchObject({ userId: '8', inGuild: false })
    tick(2000)
    stats.onJoin({ target_id: G, extra: { body: { user_id: '8', joined_at: at() } } })
    expect(stats.dashboard().recentJoins[0]).toMatchObject({ userId: '8', inGuild: true })
    expect(events('return')).toEqual([expect.objectContaining({ user_id: '8', note: 'rejoin' })])
    await stats.sync()
    expect(events('join')).toHaveLength(3)
    expect(db.sql.prepare("SELECT joined_at FROM kook_member_activity WHERE user_id='8'").get().joined_at).toBe(at())
  })

  it('网关漏掉重进时按新入服时间补记一次回流，原渠道保留身份并标记离开', async () => {
    const { stats, kook, tick, at } = setup([member(1, { joined: T0 - DAY })])
    await stats.sync()
    db.sql.prepare(`INSERT INTO kook_invites(url_code,guild_id,url,label,origin,created_at,added_at)
      VALUES('old',?,'example','旧渠道','imported',?,?)`).run(G, T0 - DAY, T0 - DAY)
    db.sql.prepare("INSERT INTO kook_invite_members(url_code,joined_at,tag,user_id) VALUES('old',?,'0001','1')").run(T0 - DAY)
    tick(5000)
    kook.set([member(1, { joined: at() })])
    await stats.sync()
    tick(5000)
    await stats.sync()
    expect(events('join')).toHaveLength(2)
    expect(events('return')).toEqual([expect.objectContaining({ user_id: '1', source: 'list', note: 'rejoin' })])
    expect(db.sql.prepare('SELECT user_id,left_guild FROM kook_invite_members').get()).toEqual({ user_id: '1', left_guild: 1 })
  })

  it('看板数据：今日数字、按天序列、今天的在线曲线、最近新进和员工在线', async () => {
    const { stats, kook, tick } = setup([member(1, { online: true }), member(2, { joined: T0 - DAY, active: T0 - 60e3 })])
    db.save('staff', [...db.load('staff'), { id: 's9001', username: 'kook_s9001', name: '测试打手', role: 'booster', status: 'active', kookId: '1', createdAt: T0 }])
    kook.setOnline(5)
    await stats.sync()
    tick(10 * 60e3)
    kook.setOnline(9)
    await stats.sync()
    const d = stats.dashboard({ days: 7 })
    expect(d.ready).toBe(true)
    expect(d.guildName).toBe('测试服')
    expect(d.now).toMatchObject({ members: 2, online: 9 })
    expect(d.series).toHaveLength(7)
    expect(d.series.at(-1)).toMatchObject({ day: '2026-12-18', active: 2, peakOnline: 9, avgOnline: 7, members: 2 })
    expect(d.series.at(-2)).toMatchObject({ day: '2026-12-17', joins: 1, active: null })
    expect(d.trackingSince).toBe('2026-12-18')
    expect(d.online.today).toHaveLength(2)
    expect(d.recentJoins[0]).toMatchObject({ userId: '2', nickname: '成员2', inGuild: true })
    expect(d.staff).toEqual([expect.objectContaining({ id: 's9001', name: '测试打手', online: true, inGuild: true })])
  })

  it('同时只跑一次；手动刷新 1 分钟内不重复拉取', async () => {
    const { stats, tick } = setup([member(1)])
    await Promise.all([stats.sync(), stats.sync()])
    expect(db.sql.prepare('SELECT count(*) n FROM kook_guild_samples').get().n).toBe(1)
    tick(30e3)
    await stats.refresh()
    expect(db.sql.prepare('SELECT count(*) n FROM kook_guild_samples').get().n).toBe(1)
    tick(31e3)
    await stats.refresh()
    expect(db.sql.prepare('SELECT count(*) n FROM kook_guild_samples').get().n).toBe(2)
  })

  it('拉取失败记下原因，不写半截数据', async () => {
    const kook = fakeKook([member(1)])
    const call = { get: (path, q) => (path === '/guild/user-list' && q.page === 1 ? Promise.reject(new Error('KOOK 限流')) : kook.call.get(path, q)) }
    const stats = createKookStats({ db, call, now: () => T0, log: quiet })
    await stats.sync()
    expect(stats.state.lastError).toBe('KOOK 限流')
    expect(db.sql.prepare('SELECT count(*) n FROM kook_guild_samples').get().n).toBe(0)
  })

  it('接口：没有机器人时看板接口不存在，审计有中文名', () => {
    const routes = kookRoutes(db)
    expect(() => routes['GET /admin/kook/dashboard']({})).toThrow()
    expect(labelOf('POST /admin/kook/dashboard/refresh')).toBe('刷新 KOOK 看板')
  })
})
