import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import { openDatabase } from '../server/database.mjs'
import { createKookStats, STATS_INTERVAL } from '../server/kook-stats.mjs'
import { servicePrice } from '../src/constants/vip.js'
import { saveCustomers } from '../src/mock/identity.js'
import { localShop } from './local-helpers.js'

const guild = '83001'
const at = Date.parse('2026-12-18T12:00:00+08:00')
const url = n => 'https://img.kookapp.cn/avatars/' + n + '.png/icon'
const person = (id, patch = {}) => ({
  id: String(id), username: 'Moon' + id, identify_num: '0290', nickname: '阿月' + id,
  roles: ['77'], online: true, active_time: at - 1000, joined_at: at - 86400e3,
  avatar: url(id), mobile: 'should-not-be-saved', ...patch,
})
const credentials = username => ({ username, password: 'pass-test1', confirmPassword: 'pass-test1' })
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRfkAAAAASUVORK5CYII='
let shop, stats
afterEach(async () => { stats?.close(); await shop?.close(); shop = stats = null })

function bind(db, ids) {
  const list = ids.map((kookId, i) => ({
    id: i + 1, kookId: String(kookId), kookName: '本地' + i, vipFloor: 2, kookTag: '保底', createdAt: at - 20000,
  }))
  db.transaction(() => saveCustomers(db, list))
}

function mock(db, members, timers) {
  const api = {
    members, time: at, guild, counts: null,
    user: id => person(id),
    get: vi.fn(async (path, q) => {
      if (path === '/guild/list') return { items: (api.guilds || [api.guild]).map(id => ({ id })) }
      if (path === '/channel/view') return api.channel()
      if (path === '/guild/view') return { id: api.guild, roles: [{ role_id: 77, name: 'VIP6' }] }
      if (path === '/user/view') return api.user(q.user_id)
      if (path !== '/guild/user-list') throw new Error('不应请求其他接口')
      if (api.fail) throw new Error('模拟采集失败')
      const start = (q.page - 1) * q.page_size
      return { user_count: api.counts ?? api.members.length, items: api.members.slice(start, start + q.page_size),
        meta: { page: q.page, page_total: Math.ceil(api.members.length / q.page_size) } }
    }),
    async next() { api.time += STATS_INTERVAL; await stats.sync() },
  }
  stats = createKookStats({ db, now: () => api.time, call: api, log: { warn() {} }, timers })
  return api
}

it('一轮只翻一次成员列表，去重顾客、员工和打手，只有已绑定账号保存展示字段', async () => {
  shop = await localShop()
  const { db } = shop
  bind(db, Array.from({ length: 203 }, (_, i) => i < 201 ? 3001 + i : ''))
  const admin = shop.client()
  const owner = await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
  await admin.post('/admin/staff/kook', { id: owner.id, kookId: '3001' })
  const timers = { setTimeout: vi.fn(), clearTimeout: vi.fn() }
  const api = mock(db, Array.from({ length: 200 }, (_, i) => person(3001 + i)).concat(person(9000)), timers)
  expect(STATS_INTERVAL).toBe(600000)
  stats.start()
  expect(timers.setTimeout).toHaveBeenCalledTimes(1)
  expect(timers.setTimeout.mock.calls[0][1]).toBe(30000)
  timers.setTimeout.mock.calls[0][0]()
  await Promise.all([stats.refresh(), stats.sync(), stats.sync()])
  expect(stats.state.lastError).toBe('')
  expect(timers.setTimeout.mock.calls[1][1]).toBe(STATS_INTERVAL)
  expect(api.get.mock.calls.map(([p]) => p)).toEqual([
    '/guild/list', '/guild/view', '/guild/user-list', '/guild/user-list', '/guild/user-list', '/user/view',
  ])
  const map = db.kookProfiles()
  expect(map.size).toBe(201)
  expect(stats.dashboard().profileCoverage).toEqual({ bound: 201, avatars: 201 })
  expect(map.get('3001')).toMatchObject({
    username: 'Moon3001', identifyNum: '0290', nickname: '阿月3001', roles: ['VIP6'],
    avatar: url(3001), activeAt: at - 1000, inGuild: true, online: true, syncedAt: at,
  })
  expect(map.get('3201')).toMatchObject({ inGuild: false, roles: [], online: null, username: 'Moon3201', avatar: url(3201) })
  expect(map.has('9000')).toBe(false)
  expect((await admin.get('/admin/me')).kookAvatar).toBe(url(3001))
  const rows = db.sql.prepare('SELECT * FROM kook_profiles').all()
  expect(rows).toHaveLength(201)
  expect(JSON.stringify(rows)).not.toContain('should-not-be-saved')
  api.get.mockClear()
  await api.next()
  expect(api.get.mock.calls.some(([path]) => path === '/user/view')).toBe(false)
  expect(db.load('customers').every(c => c.vipFloor === 2)).toBe(true)
  expect(db.sql.prepare('SELECT count(*) n FROM kook_role_tasks').get().n).toBe(0)
})

it('保留曾用名，移除绑定后不串号，KOOK 改名不改商城昵称、会员保底或本人上传的头像', async () => {
  shop = await localShop()
  const admin = shop.client(), buyer = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
  const u = await buyer.post('/auth/register', credentials('buyer'))
  const avatar = (await buyer.post('/user/profile', { nickname: '商城昵称', avatar: png })).avatar
  const c = await admin.post('/admin/customers/save', { userId: u.id, kookId: '101', kookName: '档案名', vipFloor: 2, note: '内部备注' })
  const api = mock(shop.db, [person(101), person(102, { nickname: '阿月101' })])
  await stats.sync()
  const after = await buyer.get('/user/profile')
  expect(after).toMatchObject({ nickname: '商城昵称', avatar, kookAvatar: url(101), vip: { floor: 2 } })
  expect(after.kookProfile).toBeUndefined()
  api.members = [person(101, { nickname: '月亮', online: false, avatar: url('new'), roles: [] })]
  await api.next()
  await api.next()
  const detail = await admin.get('/admin/users/detail', { id: u.id })
  expect(detail).toMatchObject({
    avatar, kookAvatar: url('new'), nickname: '商城昵称', vip: { floor: 2 },
    kookProfile: { nickname: '月亮', online: false, roles: [], aliases: ['阿月101'] },
    roster: { kookName: '档案名', updatedAt: c.updatedAt },
  })
  for (const keyword of ['月亮', '阿月101', 'moon101#0290', '商城昵称', '档案名']) {
    expect((await admin.get('/admin/users/list', { keyword })).total).toBe(1)
    const result = await admin.get('/admin/assisted/customers', { keyword })
    expect(result.list).toMatchObject([{ kookName: '月亮', userId: u.id, avatar, kookAvatar: url('new') }])
    expect(result.list[0]).not.toHaveProperty('kookProfile')
    expect(JSON.stringify(result.list)).not.toContain('内部备注')
  }
  const quote = await admin.get('/admin/assisted/quote', { goodsId: 'top-02', userId: u.id })
  const { price } = servicePrice(quote.options.find(o => o.id === 'p11'))
  const order = await admin.post('/admin/orders/create', {
    userId: u.id, kookId: c.kookId, goodsId: 'top-02', optionId: 'p11', expectedAmount: price,
    form: ['PC 国服'], gameId: 'game', teamCode: 'test', quantity: 1,
  }, { 'Idempotency-Key': randomUUID() })
  const staffOrder = await admin.get('/admin/orders/detail', { id: order.id })
  expect(staffOrder.buyer).toMatchObject({ avatar, kookAvatar: url('new') })
  expect(staffOrder.buyer).not.toHaveProperty('kookProfile')
  expect((await admin.get('/admin/orders/list', { buyer: '阿月101' })).total).toBe(1)
  expect(JSON.stringify(shop.db.load('orders'))).not.toContain('img.kookapp.cn')
  expect((await buyer.post('/user/profile', { bio: '个人资料', kookAvatar: url('bad') })).avatar).toBe(avatar)
  expect((await buyer.post('/user/profile', { avatar: '' }))).toMatchObject({ avatar: '', kookAvatar: url('new') })
  await shop.restart()
  expect((await buyer.get('/user/profile')).kookAvatar).toBe(url('new'))
  const changed = await admin.post('/admin/customers/save', { ...c, kookId: '102' })
  expect((await buyer.get('/user/profile')).kookAvatar).toBe('')
  expect((await admin.get('/admin/users/list', { keyword: '阿月101' })).total).toBe(0)
  const next = mock(shop.db, [person(102, { nickname: '同名' })])
  await stats.sync()
  expect((await buyer.get('/user/profile')).kookAvatar).toBe(url(102))
  expect(shop.db.kookProfiles().get('102').aliases).toEqual([])
  await admin.post('/admin/customers/save', { ...changed, kookId: '' })
  await next.next()
  expect(shop.db.sql.prepare('SELECT count(*) n FROM kook_profiles').get().n).toBe(0)
})

it('员工和打手均显示 KOOK 头像，上传头像、姓名和接单开关保持不变，商城只收到展示信息', async () => {
  shop = await localShop()
  const admin = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
  const cs = await admin.post('/admin/staff/save', { ...credentials('support'), name: '客服一', role: 'cs' })
  const booster = await admin.post('/admin/staff/booster', { name: '打手甲', avatar: png, rank: '魔王', games: ['df-top'], online: false })
  for (const [id, kookId] of [[cs.id, '101'], [booster.id, '102']]) await admin.post('/admin/staff/kook', { id, kookId })
  const before = shop.db.load('staff')
  const api = mock(shop.db, [person(101), person(102)])
  await stats.sync()
  api.members = [person(101, { nickname: '客服新名' }), person(102, { nickname: '打手新名', avatar: url(777) })]
  await api.next()
  const rows = await admin.get('/admin/staff/list')
  expect(rows.find(r => r.id === cs.id)).toMatchObject({ kookAvatar: url(101), kookProfile: { nickname: '客服新名' } })
  const row = rows.find(r => r.id === booster.id)
  expect(row).toMatchObject({ name: '打手甲', rank: '魔王', online: false, kookAvatar: url(777), kookProfile: { online: true } })
  expect(row.avatar).toMatch(/^\/api\/files\//)
  expect(shop.db.load('staff')).toEqual(before)
  expect((await admin.get('/admin/staff/list', { keyword: '阿月102' })).map(x => x.id)).toEqual([booster.id])
  const publicCard = (await shop.client().get('/boosters')).find(r => r.id === booster.id)
  expect(publicCard).toMatchObject({ avatar: row.avatar, kookAvatar: url(777) })
  for (const key of ['kookId', 'kookProfile', 'aliases', 'roles', 'activeAt']) expect(publicCard).not.toHaveProperty(key)
})

it('看板按现任岗位展示头像，转客服后打手的自传头像保留在归档，转回后恢复优先展示', async () => {
  shop = await localShop()
  const admin = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
  const { id } = await admin.post('/admin/staff/save', { ...credentials('operator1'), name: '小甲', role: 'booster', games: ['df-top'] })
  await admin.post('/admin/staff/booster', { id, avatar: png, rank: '魔王' })
  await admin.post('/admin/staff/kook', { id, kookId: '101' })
  mock(shop.db, [person(101)])
  await stats.sync()
  const card = () => stats.dashboard().staff.find(s => s.id === id)
  const { avatar } = card()
  expect(avatar).toMatch(/^\/api\/files\//)
  const employee = { id, name: '小甲', username: 'operator1' }
  await admin.post('/admin/staff/save', { ...employee, role: 'cs' })
  expect(card()).toMatchObject({ role: 'cs', rank: '', kookAvatar: url(101) })
  expect(card()).not.toHaveProperty('avatar')
  await admin.post('/admin/staff/save', { ...employee, role: 'booster', games: ['df-top'] })
  expect(card()).toMatchObject({ rank: '魔王', avatar, kookAvatar: url(101) })
})

it('采集失败、危险地址、名单缺页、临时缺字段不清空已有头像，进退服事件优先', async () => {
  shop = await localShop()
  bind(shop.db, ['101'])
  const api = mock(shop.db, [person(101), person(102)])
  const current = () => shop.db.kookProfiles().get('101')
  await stats.sync()
  api.fail = true
  await api.next()
  expect(stats.state.lastError).toBe('模拟采集失败')
  expect(current()).toMatchObject({ avatar: url(101), syncedAt: at })
  api.fail = false
  api.members = [person(101, { avatar: 'https://invalid.example/img' })]
  await api.next()
  expect(current().avatar).toBe(url(101))
  api.counts = 2
  api.members = [person(102)]
  await api.next()
  expect(current().inGuild).toBe(true)
  const exit = api.time + 100
  stats.onExit({ target_id: guild, extra: { body: { user_id: '101', exited_at: api.time } } })
  expect(current()).toMatchObject({ inGuild: false, online: null, avatar: url(101), roles: [] })
  stats.record(guild, [person(101)], { members: 1 }, exit, api.time - 500)
  expect(current().inGuild).toBe(false)
  api.time += 200
  stats.onJoin({ target_id: guild, extra: { body: { user_id: '101', joined_at: api.time } } })
  expect(current()).toMatchObject({ inGuild: true, online: null })
  api.members = [person(101, { joined_at: api.time, avatar: '', vip_avatar: url('back') })]
  await api.next()
  expect(current()).toMatchObject({ inGuild: true, avatar: url('back') })
})

it('名单外账号限量补查，错误 ID 不写入，切服不会复用旧资料', async () => {
  shop = await localShop()
  const { db } = shop
  bind(db, ['101', '102', '103', '104', '105'])
  const api = mock(db, [person(999)])
  api.user = () => person('999')
  await stats.sync()
  expect(api.get.mock.calls.filter(([p]) => p === '/user/view')).toHaveLength(3)
  expect([...db.kookProfiles().values()].every(r => !r.avatar)).toBe(true)
  api.user = id => person(id)
  await api.next()
  expect(api.get.mock.calls.filter(([p]) => p === '/user/view')).toHaveLength(5)
  await api.next()
  expect(api.get.mock.calls.filter(([p]) => p === '/user/view')).toHaveLength(5)
  expect(db.kookProfiles().get('104').avatar).toBe(url(104))
  db.save('settings', { ...db.load('settings'), kook: { guildId: '777' } })
  await api.next()
  expect(stats.state.lastError).toContain('服务器不可用')
  expect(stats.dashboard()).toMatchObject({ guildId: '777', recentJoins: [], lastSyncAt: 0, now: null })
  expect(db.kookProfiles().size).toBe(0)
  api.guild = '777'
  api.members = [person(104, { nickname: '另一服', avatar: '' })]
  await api.next()
  expect(db.kookProfiles().get('104')).toMatchObject({ nickname: '另一服', aliases: [], avatar: '' })
})

it('频道无法确认时不切换到列表首服，更换频道后立即隐藏旧服资料，忽略途中失效的名单', async () => {
  shop = await localShop()
  const { db } = shop
  bind(db, ['101'])
  const changeChannel = id => db.save('settings', { ...db.load('settings'), kook: { boosterChannelId: id } })
  changeChannel('700')
  const userId = db.load('customers')[0].userId
  const api = mock(db, [person(101)])
  api.guilds = ['777', guild]
  api.channel = () => ({ guild_id: guild })
  await stats.sync()
  expect(db.kookAvatarForBuyer(userId)).toBe(url(101))
  api.guild = '777'
  api.channel = () => { throw new Error('频道超时') }
  await api.next()
  expect(stats.state.lastError).toBe('频道超时')
  expect(db.kookProfiles().get('101')).toMatchObject({ syncedAt: at, avatar: url(101) })
  expect(api.get.mock.calls.filter(([p]) => p === '/guild/user-list')).toHaveLength(1)
  changeChannel('701')
  expect(stats.dashboard()).toMatchObject({ ready: false, lastSyncAt: 0, guildName: '' })
  expect(db.kookProfiles().size).toBe(0)
  expect(db.kookAvatarForBuyer(userId)).toBe('')
  api.channel = () => { changeChannel('703'); return { guild_id: '777' } }
  await api.next()
  expect(db.kookProfiles().size).toBe(0)
  api.channel = () => ({ guild_id: '777' })
  api.members = [person(101, { nickname: '新服务器名', avatar: url('updated') })]
  await api.next()
  expect(db.kookProfiles().get('101')).toMatchObject({ nickname: '新服务器名', aliases: [], avatar: url('updated') })
})

it('名单外补查遵守限流窗口，不拖累主采集，权限恢复后跟随下轮重试，换绑丢弃迟到的结果', async () => {
  shop = await localShop()
  const { db } = shop
  bind(db, ['101', '102', '103'])
  const api = mock(db, [person(101)])
  const requests = () => api.get.mock.calls.filter(([p]) => p === '/user/view')
  api.user = () => { throw Object.assign(new Error('限流'), { retryAt: at + 2 * STATS_INTERVAL }) }
  await stats.sync()
  expect(stats.dashboard().profileWarning).toContain('限流')
  expect(requests()).toHaveLength(1)
  api.members = [person(101, { nickname: '正常更新' })]
  await api.next()
  expect(requests()).toHaveLength(1)
  expect(db.kookProfiles().get('101').nickname).toBe('正常更新')
  api.user = () => { throw Object.assign(new Error('无权限'), { auth: true }) }
  await api.next()
  expect(stats.dashboard().profileWarning).toContain('权限')
  expect(requests()).toHaveLength(2)
  api.user = id => {
    if (id === '102') bind(db, ['101', '104', '103'])
    return person(id)
  }
  await api.next()
  expect(stats.dashboard().profileWarning).toBe('')
  expect(db.kookProfiles().has('102')).toBe(false)
  expect(db.kookProfiles().get('103').avatar).toBe(url(103))
  expect(db.sql.prepare("SELECT avatar FROM kook_profiles WHERE kook_id='102'").get().avatar).toBe('')
  await api.next()
  expect(db.kookProfiles().get('104').avatar).toBe(url(104))
})

it('大量成员突然缺席需连续两轮完整名单确认，名单缺页不会误标退服', async () => {
  shop = await localShop()
  bind(shop.db, ['101'])
  const api = mock(shop.db, Array.from({ length: 10 }, (_, i) => person(101 + i)))
  const current = () => shop.db.kookProfiles().get('101')
  await stats.sync()
  api.members = api.members.slice(6)
  await api.next()
  expect(current().inGuild).toBe(true)
  api.counts = 10
  await api.next()
  api.counts = null
  await api.next()
  expect(current().inGuild).toBe(true)
  await api.next()
  expect(current()).toMatchObject({ inGuild: false, online: null, roles: [], avatar: url(101) })
  expect(stats.dashboard().todayStats.exits).toBe(6)
})

it('从 v11 启动先备份，新增展示表不修改原有上传与名册，重启可重复读取', async () => {
  shop = await localShop({ prepare(root) {
    const db = openDatabase(root)
    try {
      bind(db, ['101'])
      const users = db.load('users')
      users[0].avatar = png
      db.transaction(() => db.save('users', users))
      db.sql.exec('DROP VIEW kook_profile_targets; DROP TABLE kook_profiles; PRAGMA user_version=11')
    } finally { db.close() }
  } })
  expect(readdirSync(join(shop.root, 'backups')).some(x => x.startsWith('upgrade-'))).toBe(true)
  expect(shop.db.sql.prepare('PRAGMA user_version').get().user_version).toBeGreaterThanOrEqual(12)
  expect(shop.db.kookProfiles().size).toBe(0)
  expect(shop.db.load('customers')[0].kookId).toBe('101')
  const [user] = shop.db.load('users')
  expect(user.avatar).toMatch(/^\/api\/files\//)
  mock(shop.db, [person(101)])
  await stats.sync()
  await shop.restart()
  expect(shop.db.load('users')[0]).toEqual(user)
  expect(shop.db.kookProfiles().get('101').avatar).toBe(url(101))
  expect(shop.db.sql.prepare('PRAGMA foreign_key_check').all()).toEqual([])
})
