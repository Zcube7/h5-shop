// KOOK 推广渠道：新建、导入、停用链接，按链接统计进服留存，把被邀请的人对上成员并算消费，成员邀请排行。
import { mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../server/database.mjs'
import { codeOf, createKookInvites } from '../server/kook-invites.mjs'
import { labelOf } from '../server/audit-labels.mjs'
import { createKookStats } from '../server/kook-stats.mjs'
import { backfillOrderSources } from '../server/kook-attribution.mjs'
import { blankOrder } from '../src/mock/orders.js'
import { migratePeople } from '../server/people-v4.mjs'
import { legacyDatabase } from './fixtures/legacy-db.js'

const DAY = 86400e3
const G = '3001'
const T0 = Date.parse('2026-12-18T12:00:00+08:00')
const quiet = { warn() {}, error() {}, info() {} }
let root, db

beforeEach(() => {
  root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-kook-invites-'))
  db = openDatabase(root)
})
afterEach(() => {
  db?.sql.close()
  rmSync(root, { recursive: true, force: true, maxRetries: 3 })
})

// 假 KOOK：邀请链接和每条链接的被邀请人。被邀请人只有打码昵称（**名#编号），和真实接口一样。
function fakeKook() {
  const links = new Map() // code → { url, channel_id, user, invitees: [] }
  const calls = []
  let n = 0
  const post = async (path, body) => {
    calls.push([path, body])
    if (path === '/invite/create') {
      const code = 'Ab' + ++n
      links.set(code, { url: 'https://kook.top/' + code, channel_id: body.channel_id || '0', user: { id: '9999', username: 'bot', identify_num: '0001' }, invitees: [] })
      return { url: 'https://kook.top/' + code }
    }
    if (path === '/invite/delete') { links.delete(body.url_code); return {} }
    throw new Error('未模拟的接口 ' + path)
  }
  post.get = async (path, q = {}) => {
    calls.push([path, q])
    if (path === '/guild/list') return { items: [{ id: G, name: '测试服' }] }
    if (path === '/channel/view') return { id: q.target_id, guild_id: G, name: '新人报到' }
    if (path === '/invite/list') {
      const items = [...links].map(([code, l]) => ({ url_code: code, url: l.url, channel_id: l.channel_id, channel_name: '', user: l.user, invitees_count: l.invitees.length, created_at: T0 - DAY, expire_time: 0, remaining_times: -1 }))
      const page = Number(q.page), size = Number(q.page_size)
      return { items: items.slice((page - 1) * size, page * size), meta: { page, page_total: Math.max(1, Math.ceil(items.length / size)) } }
    }
    if (path === '/invite/invitees') {
      const l = links.get(q.id)
      const all = l?.invitees || []
      const page = Number(q.page), size = Number(q.page_size)
      return {
        items: all.slice((page - 1) * size, page * size), meta: { page, page_total: Math.ceil(all.length / size) },
        count: all.length, keep_count: all.filter((i) => i.status === 0).length, loss_count: all.filter((i) => i.status !== 0).length,
      }
    }
    throw new Error('未模拟的接口 ' + path)
  }
  return { call: post, links, calls }
}

const invitee = (tag, { joined = T0 - DAY, active = T0 - 3600e3, left = false } = {}) =>
  ({ status: left ? 254 : 0, joined_time: joined, active_time: active, show_name: '**X#' + tag })

function setup({ members = [] } = {}) {
  const kook = fakeKook()
  const latest = { guildId: G, at: T0, byId: new Map(members.map((m) => [m.id, m])) }
  const inv = createKookInvites({ db, call: kook.call, membersOf: () => latest, now: () => T0, log: quiet })
  return { kook, inv, latest }
}

function buyer(kookId = '601') {
  db.save('users', [{ id: '20001', username: 'kook-1', nickname: '顾客甲', managed: true, joinedAt: T0 - DAY }])
  db.save('customers', [{ id: 1, kookName: '顾客甲', kookId, userId: '20001', createdAt: T0 - DAY }])
}

const order = (id, createdAt, fields) => blankOrder({
  id, createdAt, userId: '20001', amount: 1000, offlineService: true, status: 'serving', firstStartedAt: createdAt,
  contactType: 'kook', contact: '顾客甲', gameId: '测试', goods: { deliverMode: 'service' }, ...fields,
})
const source = id => db.sql.prepare('SELECT url_code FROM kook_order_sources WHERE order_id=?').get(id).url_code

describe('KOOK 推广渠道', () => {
  it('从链接里取邀请码', () => {
    expect(codeOf('https://kook.top/AbCd12')).toBe('AbCd12')
    expect(codeOf('https://kook.top/')).toBe('')
    expect(codeOf('不是链接')).toBe('')
  })

  it('新建链接：检查名称、有效期和次数；不指定频道时按服务器建；同名在用的渠道不能重复', async () => {
    const { kook, inv } = setup()
    await expect(inv.create({ label: '' })).rejects.toThrow('推广来源名称')
    await expect(inv.create({ label: '字'.repeat(21) })).rejects.toThrow('最多 20 个字')
    await expect(inv.create({ label: '抖音 A', duration: 999 })).rejects.toThrow('有效期')
    await expect(inv.create({ label: '抖音 A', times: 3 })).rejects.toThrow('使用次数')
    const a = await inv.create({ label: '抖音 A', note: '主页置顶', duration: 0, times: -1, by: 's1001' })
    expect(a).toMatchObject({ urlCode: 'Ab1', url: 'https://kook.top/Ab1', label: '抖音 A', origin: 'created', status: 'active', expireAt: null, maxUses: null })
    expect(kook.calls.find(([p]) => p === '/invite/create')[1]).toEqual({ guild_id: G, duration: 0, setting_times: -1 })
    const b = await inv.create({ label: '小红书 B', channelId: '777', duration: 604800, times: 100 })
    expect(b).toMatchObject({ channelId: '777', channelName: '新人报到', expireAt: T0 + 604800e3, maxUses: 100 })
    expect(kook.calls.filter(([p]) => p === '/invite/create')[1][1]).toEqual({ channel_id: '777', duration: 604800, setting_times: 100 })
    await expect(inv.create({ label: '抖音 A' })).rejects.toThrow('已经有叫「抖音 A」')
  })

  it('统计：进服、留存、离开、近 7/30 天进服、7 天活跃；按进服时间和编号对上成员（差 1 秒也算），离开的不对', async () => {
    const members = [
      { id: '501', identify_num: '1111', joined_at: T0 - DAY + 400, online: true },
      { id: '502', identify_num: '2222', joined_at: T0 - 10 * DAY + 1000 }, // 差 1 秒
      { id: '503', identify_num: '3333', joined_at: T0 - 40 * DAY },
    ]
    const { kook, inv } = setup({ members })
    const link = await inv.create({ label: '主播 C' })
    kook.links.get(link.urlCode).invitees = [
      invitee('1111', { joined: T0 - DAY }),
      invitee('2222', { joined: T0 - 10 * DAY, active: T0 - 9 * DAY }),
      invitee('3333', { joined: T0 - 40 * DAY }),
      invitee('4444', { joined: T0 - 2 * DAY, left: true }),
      ...Array.from({ length: 60 }, (_, i) => invitee(String(9000 + i), { joined: T0 - 50 * DAY, active: T0 - 20 * DAY })),
    ]
    await inv.syncAll()
    const row = inv.list().links[0]
    expect(row).toMatchObject({ total: 64, kept: 63, lost: 1, joined7: 2, joined30: 3, active7: 2, matched: 3 })
    // 翻了两页（每页 50）
    expect(kook.calls.filter(([p, q]) => p === '/invite/invitees' && q.id === link.urlCode).map(([, q]) => q.page)).toEqual([1, 2])
    expect(db.sql.prepare("SELECT count(*) n FROM kook_invite_members WHERE tag='4444' AND user_id IS NULL").get().n).toBe(1)
    expect(db.sql.prepare('SELECT total,kept,lost FROM kook_invite_daily').get()).toEqual({ total: 64, kept: 63, lost: 1 })
  })

  it('邀请数据晚于订单到达，只补下单时已经入服的关联买家，按有效消费统计', async () => {
    const members = [
      { id: '601', identify_num: '0601', joined_at: T0 - DAY },
      { id: '602', identify_num: '0602', joined_at: T0 - DAY },
      { id: '603', identify_num: '0603', joined_at: T0 - DAY },
    ]
    // 代客下单建的代管买家可以直接写入
    db.save('users', [...db.load('users'), { id: '20001', username: 'kook-1', nickname: '顾客甲', managed: true, joinedAt: T0 }, { id: '20002', username: 'kook-2', nickname: '顾客乙', managed: true, joinedAt: T0 }])
    db.save('customers', [
      { id: 1, kookName: '顾客甲', kookTag: '板板', vipFloor: 0, kookId: '601', userId: '20001', createdAt: T0 },
      { id: 2, kookName: '顾客乙', kookTag: '板板', vipFloor: 0, kookId: '602', userId: '20002', createdAt: T0 },
      { id: 3, kookName: '顾客丙', kookTag: '板板', vipFloor: 0, kookId: '603', createdAt: T0 },
    ])
    db.save('orders', [
      order('before', T0 - DAY - 1),
      order('o1', T0, { status: 'completed', amount: 5000 }),
      order('o2', T0, { status: 'completed', amount: 3000 }),
      order('o3', T0, { userId: '20002', status: 'refunded', amount: 9900 }),
    ])
    const { kook, inv } = setup({ members })
    const link = await inv.create({ label: '老客推荐' })
    kook.links.get(link.urlCode).invitees = members.map((m) => invitee(m.identify_num, { joined: m.joined_at }))
    await inv.syncAll()
    expect(inv.list().links[0]).toMatchObject({ matched: 3, roster: 3, buyers: 1, orders: 2, spent: 8000 })
    expect(source('before')).toBeNull()
    expect(source('o1')).toBe(link.urlCode)
  })

  it('甲首获、乙回流，建单后跨渠道开工不移单，退款只冲原渠道，离开期间不归因', async () => {
    buyer()
    const first = T0 - DAY
    const { kook, inv, latest } = setup({ members: [{ id: '601', identify_num: '0601', joined_at: first }] })
    const stats = createKookStats({ db, call: kook.call, now: () => T0, log: quiet })
    const a = (await inv.create({ label: '甲' })).urlCode
    const b = (await inv.create({ label: '乙' })).urlCode
    const link = code => inv.list().links.find(x => x.urlCode === code)
    kook.links.get(a).invitees = [invitee('0601', { joined: first })]
    await inv.syncAll()
    db.save('orders', [order('A', first + 1000, { status: 'dispatching', firstStartedAt: null })])
    expect(source('A')).toBe(a)
    expect(link(a).spent).toBe(0)
    stats.onExit({ target_id: G, extra: { body: { user_id: '601', exited_at: first + 10000 } } })
    db.save('orders', [order('outside', first + 11000)])
    const second = first + 20000
    stats.onJoin({ target_id: G, extra: { body: { user_id: '601', joined_at: second } } })
    db.save('orders', [order('B', second + 1000, { amount: 1800 })])
    expect(source('B')).toBeNull()
    latest.byId.get('601').joined_at = second
    kook.links.get(a).invitees[0].status = 254
    kook.links.get(b).invitees = [invitee('0601', { joined: second })]
    await inv.syncAll()
    expect(source('outside')).toBeNull()
    expect(source('B')).toBe(b)
    const old = db.load('orders').find(o => o.id === 'A')
    db.save('orders', [{ ...old, status: 'serving', firstStartedAt: T0 }])
    expect(link(a)).toMatchObject({ firstCustomers: 1, returningCustomers: 0, roster: 0, orders: 1, spent: 1000 })
    expect(link(b)).toMatchObject({ firstCustomers: 0, returningCustomers: 1, roster: 1, orders: 1, spent: 1800 })
    db.save('orders', [{ ...db.load('orders').find(o => o.id === 'A'), status: 'refunded', refundedAt: T0 }])
    expect(link(a)).toMatchObject({ orders: 0, buyers: 0, spent: 0 })
    expect(link(b)).toMatchObject({ orders: 1, buyers: 1, spent: 1800 })
    expect(source('A')).toBe(a)
  })

  it('缺少绑定的旧单保持未知，已绑定但延迟同步的订单按下单快照补齐，之后换绑不改消费', async () => {
    buyer('')
    db.save('orders', [order('none', T0 - 20)])
    const bind = kookId => db.save('customers', [{ ...db.load('customers')[0], kookId, updatedAt: T0 - 10 }])
    bind('601')
    db.save('orders', [order('old', T0 - 9)])
    bind('602')
    db.save('orders', [order('new', T0)])
    const { kook, inv } = setup({ members: ['601', '602'].map(id => ({ id, identify_num: id, joined_at: T0 - DAY })) })
    const codes = []
    for (const id of ['601', '602']) {
      const { urlCode } = await inv.create({ label: id })
      codes.push(urlCode)
      kook.links.get(urlCode).invitees = [invitee(id)]
    }
    await inv.syncAll()
    bind('601')
    await inv.syncAll()
    expect(['none', 'old', 'new'].map(source)).toEqual([null, ...codes])
    expect(inv.list().links.map(row => row.spent)).toEqual([1000, 1000])
  })

  it('同服时间和编号重合、多个链接对应同一进服、跨服同一账号均不能猜测归属', async () => {
    buyer()
    const first = { id: '601', identify_num: '0601', joined_at: T0 - DAY }
    const { kook, inv, latest } = setup({ members: [first, { ...first, id: '602', joined_at: first.joined_at + 1000 }] })
    const a = (await inv.create({ label: '甲' })).urlCode
    kook.links.get(a).invitees = [invitee('0601')]
    await inv.syncAll()
    expect(inv.list().links[0].matched).toBe(0)
    latest.byId.delete('602')
    const b = (await inv.create({ label: '乙' })).urlCode
    kook.links.get(b).invitees = [invitee('0601')]
    db.save('orders', [order('same', T0)])
    await inv.syncAll()
    expect(source('same')).toBeNull()
    db.sql.prepare("UPDATE kook_invites SET guild_id='5002' WHERE url_code=?").run(b)
    db.sql.prepare('UPDATE kook_invite_members SET joined_at=? WHERE url_code=?').run(T0 - 5000, b)
    db.save('orders', [order('other', T0)])
    expect(source('other')).toBeNull()
    db.save('settings', { ...db.load('settings'), kook: { guildId: G } })
    db.save('orders', [order('known', T0)])
    expect(source('known')).toBe(a)
  })

  it('升级时不向后改绑过的顾客追溯，重复回填不改已确认的订单', async () => {
    buyer()
    const { kook, inv } = setup({ members: [{ id: '601', identify_num: '1', joined_at: T0 - DAY }] })
    const { urlCode } = await inv.create({ label: '甲' })
    kook.links.get(urlCode).invitees = [invitee('1')]
    await inv.syncAll()
    db.save('orders', [order('older', T0 - 10), order('later', T0)])
    db.sql.exec('DELETE FROM kook_order_sources')
    db.sql.prepare('UPDATE customer_roster SET updated_at=?').run(T0 - 5)
    backfillOrderSources(db.sql)
    db.sql.prepare('UPDATE customer_roster SET kook_id=NULL').run()
    backfillOrderSources(db.sql)
    expect(source('older')).toBeNull()
    expect(source('later')).toBe(urlCode)
  })

  it('指定频道在另一个服务器时，不能用默认服同名同编号成员匹配', async () => {
    buyer()
    const { kook, inv } = setup({ members: [{ id: '601', joined_at: T0 - DAY, identify_num: '0601' }] })
    const original = kook.call.get
    kook.call.get = (path, q) => path === '/channel/view' ? { guild_id: '8888', name: '其他服' } : original(path, q)
    const { urlCode } = await inv.create({ label: '其他服', channelId: '512' })
    kook.links.get(urlCode).invitees = [invitee('0601')]
    await inv.syncAll()
    db.save('orders', [order('other', T0)])
    expect(source('other')).toBeNull()
    expect(inv.list().links[0]).toMatchObject({ roster: 0, matched: 0, spent: 0 })
  })

  it('从 v10 升级，成员表或进服事件能唯一确认的才回填，保留其余旧邀请记录', () => {
    const path = join(root, 'v10')
    legacyDatabase(path, 10, writer => {
      const { sql } = writer
      for (let i = 1; i <= 4; i++) {
        const id = '2000' + i
        writer.user({ id, username: 'u' + i, nickname: '顾客' + i, joinedAt: 1, status: 'active' })
        writer.order({ id: 'o' + i, userId: id, createdAt: T0, status: 'serving', offlineService: true, firstStartedAt: T0 })
      }
      sql.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
      migratePeople(sql)
      sql.exec('COMMIT; PRAGMA foreign_keys=ON')
      for (const name of ['roster-v5', 'roster-v6', 'order-v7', 'kook-welcome-v8', 'kook-role-v9', 'kook-stats-v10']) {
        sql.exec(readFileSync(new URL('../server/' + name + '.sql', import.meta.url), 'utf8'))
      }
      sql.prepare(`INSERT INTO kook_invites(url_code,guild_id,url,label,origin,created_at,added_at)
        VALUES('old',?,'example','旧渠道','imported',1,1)`).run(G)
      const joined = i => T0 - DAY + i * 10000
      for (let i = 1; i <= 4; i++) {
        sql.prepare('INSERT INTO customer_roster(kook_name,kook_id,user_id,created_at,updated_at) VALUES(?,?,?,1,1)')
          .run('顾客' + i, '60' + i, '2000' + i)
        sql.prepare("INSERT INTO kook_invite_members(url_code,joined_at,tag,user_id) VALUES('old',?,?,?)")
          .run(joined(i), '060' + i, '60' + i)
      }
      sql.prepare("INSERT INTO kook_member_activity(guild_id,user_id,joined_at,seen_at) VALUES(?,'601',?,?)").run(G, joined(1), T0)
      const event = sql.prepare("INSERT INTO kook_member_events(guild_id,user_id,type,source,at,day) VALUES(?,?,'join','event',?,'2026-12-17')")
      event.run(G, '602', joined(2))
      event.run(G, '603', joined(3))
      event.run(G, '999', joined(3) + 500)
      event.run('9999', '604', joined(4))
    })
    const upgraded = openDatabase(path)
    try {
      expect(upgraded.sql.prepare('SELECT user_id,verified FROM kook_invite_members ORDER BY user_id').all()).toEqual([
        { user_id: '601', verified: 1 }, { user_id: '602', verified: 1 },
        { user_id: '603', verified: 0 }, { user_id: '604', verified: 0 },
      ])
      expect(upgraded.sql.prepare('SELECT url_code FROM kook_order_sources ORDER BY order_id').all().map(row => row.url_code))
        .toEqual(['old', 'old', null, null])
    } finally { upgraded.close() }
  })

  it('导入已有链接、成员邀请排行；停用时只删除后台创建的链接', async () => {
    const { kook, inv } = setup({ members: [{ id: '700', nickname: '热心老顾客', identify_num: '7000', joined_at: T0 - 100 * DAY }] })
    kook.links.set('Old1', { url: 'https://kook.top/Old1', channel_id: '0', user: { id: '700', username: 'u700', identify_num: '7000' }, invitees: [invitee('1'), invitee('2'), invitee('3', { left: true })] })
    db.save('customers', [{ id: 1, kookName: '热心老顾客', kookTag: 'v3', vipFloor: 3, kookId: '700', createdAt: T0 }])
    const d = await inv.discover()
    expect(d.items.find((i) => i.urlCode === 'Old1')).toMatchObject({ invitees: 3, creator: { name: '热心老顾客', kind: 'customer' } })
    expect(d.ranking[0]).toMatchObject({ id: '700', name: '热心老顾客', invitees: 3, links: 1 })
    await expect(inv.importLink({ urlCode: 'Nope', label: '不存在' })).rejects.toThrow('没有这条邀请链接')
    const imported = await inv.importLink({ urlCode: 'Old1', label: '老客推荐' })
    expect(imported).toMatchObject({ origin: 'imported', creator: '热心老顾客', total: 3, kept: 2, lost: 1 })
    await expect(inv.importLink({ urlCode: 'Old1', label: '再来一次' })).rejects.toThrow('已经在推广渠道里')

    const made = await inv.create({ label: '抖音 A' })
    await inv.stop({ urlCode: made.urlCode })
    await inv.stop({ urlCode: 'Old1' })
    expect(kook.calls.filter(([p]) => p === '/invite/delete').map(([, b]) => b.url_code)).toEqual([made.urlCode])
    expect(kook.links.has('Old1')).toBe(true)
    expect(inv.list().links.map((l) => [l.label, l.status])).toEqual(expect.arrayContaining([['抖音 A', 'stopped'], ['老客推荐', 'stopped']]))
    // 停用后可以改名
    expect(inv.update({ urlCode: 'Old1', label: '老客推荐（旧）', note: '' }).label).toBe('老客推荐（旧）')
  })

  it('一条链接统计失败不影响其他链接，记下原因', async () => {
    buyer()
    db.save('orders', [order('delayed', T0)])
    const { kook, inv } = setup({ members: [{ id: '601', identify_num: '1', joined_at: T0 - DAY }] })
    const a = await inv.create({ label: '甲' })
    const b = await inv.create({ label: '乙' })
    kook.links.get(b.urlCode).invitees = [invitee('1')]
    const get = kook.call.get
    kook.call.get = (path, q) => (path === '/invite/invitees' && q.id === a.urlCode ? Promise.reject(new Error('KOOK 限流')) : get(path, q))
    await inv.syncAll()
    const rows = inv.list()
    expect(rows.lastError).toBe('KOOK 限流')
    expect(rows.links.find((l) => l.label === '甲').syncError).toBe('KOOK 限流')
    expect(rows.links.find((l) => l.label === '乙').total).toBe(1)
    expect(source('delayed')).toBe(b.urlCode)
  })

  it('审计有中文名', () => {
    expect(labelOf('POST /admin/kook/invites/create')).toBe('新建 KOOK 推广链接')
    expect(labelOf('POST /admin/kook/invites/stop')).toBe('停用 KOOK 推广渠道')
  })
})
