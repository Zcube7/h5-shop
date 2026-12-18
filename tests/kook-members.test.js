// KOOK 成员同步：归类、员工匹配、名册变更；读取 → 预览 → 应用的完整流程（假的 KOOK 接口）。
import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { classifyMember, memberPlan, normalizeMembers, originalNickname } from '../server/kook-members.mjs'
import { localShop } from './local-helpers.js'

const roles = new Map([['1', '玩神 ⋆ 魔王'], ['2', '玩神 ⋆ 明星'], ['3', '𝒗3 ⋆ 玩小帅'], ['4', '玩神 ⋆ 板板'], ['5', '玩神の客服'], ['6', '路人'], ['7', '𝒗6 ⋆ 玩神'], ['8', '玩神 ⋆ PRO'], ['9', '𝒗1 ⋆ 玩乐']])
const member = (id, nickname, roleIds = [], extra = {}) => ({ id, nickname, username: 'u' + id, identify_num: '0001', roles: roleIds, ...extra })
const booster = (id, name, extra = {}) => ({ id, name, role: 'booster', status: 'active', internalNote: '', profile: { rank: '魔王' }, ...extra })
const customer = (id, kookName, vipFloor, extra = {}) => ({ id, kookName, kookTag: '', vipFloor, kookId: '', userId: '', ...extra })

describe('成员归类', () => {
  it('一人多个角色取优先级最高的；客服看昵称；未识别；忽略机器人', () => {
    expect(classifyMember('甲', ['𝒗3 ⋆ 玩小帅', '玩神 ⋆ 魔王'])).toMatchObject({ kind: 'booster', rank: '魔王', tag: '玩神 ⋆ 魔王' })
    expect(classifyMember('甲', ['玩神 ⋆ 魔王', '玩神 ⋆ 明星'])).toMatchObject({ kind: 'booster', rank: '明星' })
    expect(classifyMember('甲', ['玩神 ⋆ 板板', '𝒗6 ⋆ 玩神'])).toMatchObject({ kind: 'customer', vipFloor: 6 })
    expect(classifyMember('玩神丶客服✨丸子', ['消防员'])).toMatchObject({ kind: 'cs' })
    expect(classifyMember('甲', ['路人'])).toMatchObject({ kind: 'unknown' })
    expect(classifyMember('甲', [])).toMatchObject({ kind: 'unknown' })
    const list = normalizeMembers([member('1', ' 甲 ', ['1']), member('2', '机器人', [], { bot: true }), member('3', '', ['99'], { username: '乙' })], roles)
    expect(list.map((m) => [m.id, m.nickname, m.kind, m.roles])).toEqual([['1', '甲', 'booster', ['玩神 ⋆ 魔王']], ['3', '乙', 'unknown', []]])
    expect(originalNickname('KOOK 原昵称：玩神✨拾壹；KOOK 身份：玩神 ⋆ 魔王')).toBe('玩神✨拾壹')
  })
})

describe('预览', () => {
  const members = normalizeMembers([
    member('101', '玩神✨拾壹', ['1']),
    member('102', '玩神✨空', ['1']), member('103', '玩神✨空', ['8']),
    member('104', '丸子', ['8']),
    member('105', '玩神✨星', ['2']),
    member('106', '玩神✨新人', ['1']),
    member('107', '路人甲', ['6']),
    member('999', '玩神✨老将', ['1']),
    member('201', '新名', ['3']), member('202', '同', ['9']), member('203', '虎尊', ['7']), member('204', '新顾客', ['4']),
    member('205', '冲突名', ['3']),
  ], roles)
  const staff = [
    booster('s1', '拾壹', { internalNote: 'KOOK 原昵称：玩神✨拾壹；' }),
    booster('s2', '空', { internalNote: 'KOOK 原昵称：玩神✨空；' }),
    booster('s3', '月亮'),
    { id: 's4', name: '丸子', role: 'cs', status: 'active', internalNote: '' },
    booster('s5', '星'), { id: 's6', name: '星', role: 'cs', status: 'active', internalNote: '' },
    booster('s7', '老将', { kookId: '999' }), booster('s8', '远方', { kookId: '888' }),
    booster('s9', '拾壹', { status: 'disabled' }), { id: 's0', name: '店主', role: 'admin', status: 'active' },
  ]
  const customers = [
    customer(1, '虎尊', 6, { kookTag: '𝒗6 ⋆ 玩神' }), customer(2, '旧名', 2, { kookId: '201', kookTag: '𝒗2 ⋆ 玩小酱', userId: '20001' }),
    customer(3, '同', 1, { kookId: '202', kookTag: '𝒗1 ⋆ 玩乐' }), customer(4, '离开的人', 3, { kookId: '777' }),
    customer(5, '冲突名', 1, { kookId: '555' }),
  ]
  const plan = memberPlan(members, staff, customers)
  const row = (id) => plan.staff.find((r) => r.staffId === id)

  it('员工：原昵称优先、唯一自动匹配、多候选需选择、冲突、已绑定、身份不一致提示', () => {
    expect(plan.staff.map((r) => r.staffId).sort()).toEqual(['s1', 's2', 's3', 's4', 's5', 's6', 's7', 's8'])
    expect(row('s1')).toMatchObject({ status: 'auto', candidates: [{ id: '101', mismatch: false }] })
    expect(row('s2')).toMatchObject({ status: 'choose' })
    expect(row('s2').candidates.map((c) => c.id)).toEqual(['102', '103'])
    expect(row('s3')).toMatchObject({ status: 'missing', candidates: [] })
    expect(row('s4')).toMatchObject({ status: 'auto', candidates: [{ id: '104', kind: 'booster', mismatch: true }] })
    expect(row('s5')).toMatchObject({ status: 'choose', conflict: true })
    expect(row('s6')).toMatchObject({ status: 'choose', conflict: true })
    expect(row('s7')).toMatchObject({ status: 'bound', member: { id: '999' } })
    expect(row('s8')).toMatchObject({ status: 'away', member: null })
    // 已绑定给老将的成员不再作为候选；系统里没有的员工单独列出。
    expect(plan.staff.some((r) => r.candidates.some((c) => c.id === '999'))).toBe(false)
    expect(plan.newStaff).toEqual([expect.objectContaining({ key: 'booster:新人', name: '新人', role: 'booster', status: 'auto', problem: '', candidates: [expect.objectContaining({ id: '106', rank: '魔王' })] })])
    expect(plan.unknown.map((m) => m.id)).toEqual(['107'])
  })

  it('名册：按 ID 改昵称和等级、按昵称补 ID、无变化计数、新增、昵称冲突、不在服务器', () => {
    const update = Object.fromEntries(plan.customers.update.map((u) => [u.id, u]))
    expect(update['203']).toMatchObject({ customerId: 1, changes: { setId: true, rename: false, relevel: false } })
    expect(update['201']).toMatchObject({ customerId: 2, linked: true, vipFloor: 3, changes: { setId: false, rename: true, relevel: true, retag: true }, from: { kookName: '旧名', vipFloor: 2 } })
    expect(plan.customers.same).toBe(1)
    expect(plan.customers.create.map((c) => [c.id, c.vipFloor, c.problem])).toEqual([
      ['204', 0, ''], ['205', 3, ''],
    ])
    expect(plan.customers.create[1].namesake).toBe(true)
    expect(plan.rosterAway.map((c) => c.kookName)).toEqual(['离开的人', '冲突名'])
    expect(plan.counts).toEqual({ members: 13, staffRoles: 7, customerRoles: 5, unknown: 1 })
  })
})

describe('员工同时是顾客', () => {
  it('打手带 𝒗 角色：照常列为员工，名册按顾客角色对上和新增；只带板板的员工不新增；同名多人跳过', () => {
    const members = normalizeMembers([
      member('301', '玩神✨Yz', ['2', '3']), member('302', '玩神✨新星', ['1', '7']), member('303', '玩神✨板', ['1', '4']),
      member('304', '重名', ['9']), member('305', '重名', ['4']),
    ], roles)
    expect(members[0]).toMatchObject({ kind: 'booster', rank: '明星', customer: { tag: '𝒗3 ⋆ 玩小帅', vipFloor: 3 } })
    const plan = memberPlan(members, [], [customer(1, '玩神✨Yz', 4, { kookTag: '𝒗4 ⋆ 玩大仙' }), customer(2, '重名', 1), customer(3, '玩神✨板', 0)])
    const update = Object.fromEntries(plan.customers.update.map((u) => [u.id, u]))
    expect(update['301']).toMatchObject({ customerId: 1, kind: 'booster', tag: '𝒗3 ⋆ 玩小帅', vipFloor: 3, changes: { setId: true, relevel: true } })
    expect(update['303']).toMatchObject({ customerId: 3, vipFloor: 0, changes: { setId: true, relevel: false } })
    expect(plan.customers.create.map((c) => [c.id, c.vipFloor])).toEqual([['302', 6]])
    expect([update['304'].problem, update['305'].problem]).toEqual(['KOOK 上有多位「重名」，请在名册里手动核对', 'KOOK 上有多位「重名」，请在名册里手动核对'])
    expect(plan.newStaff.map((g) => [g.name, g.candidates[0].customerTag])).toEqual([['Yz', '𝒗3 ⋆ 玩小帅'], ['新星', '𝒗6 ⋆ 玩神'], ['板', '玩神 ⋆ 板板']])
    expect(plan.counts).toMatchObject({ staffRoles: 3, customerRoles: 5 })
  })
})

describe('新建员工建议', () => {
  it('同名多个账号合成一条需选择；与已有员工同名、姓名过长的标出问题', () => {
    const members = normalizeMembers([
      member('401', '玩神✨uu', ['8']), member('402', '玩神✨uu', ['8']),
      member('403', '玩神丶客服✨饼子', ['5']), member('404', '玩神✨旧人', ['1']),
      member('405', '玩神✨' + '长'.repeat(21), ['1']),
    ], roles)
    const plan = memberPlan(members, [booster('s1', '旧人', { status: 'disabled' })], [])
    const by = Object.fromEntries(plan.newStaff.map((g) => [g.key, g]))
    expect(by['booster:uu']).toMatchObject({ status: 'choose', problem: '' })
    expect(by['booster:uu'].candidates.map((c) => c.id)).toEqual(['401', '402'])
    expect(by['cs:饼子']).toMatchObject({ status: 'auto', role: 'cs', roleText: '客服', problem: '' })
    expect(by['booster:旧人'].problem).toBe('系统里已有打手「旧人」')
    expect(by['booster:' + '长'.repeat(21)].problem).toBe('打手姓名最多 20 个字')
  })
})

// —— 完整流程：假的 KOOK 接口，支持 GET、分页和限流 ——
function fakeKook(pages, { limited = false } = {}) {
  const json = (body, init) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init })
  const gets = []
  async function fetch(url) {
    const u = new URL(url)
    const path = u.pathname.replace('/api/v3', '')
    if (path === '/gateway/index') return json({ code: 0, data: { url: 'wss://gateway.test/ws' } })
    gets.push(path + u.search)
    if (path === '/guild/list') return json({ code: 0, data: { items: [{ id: '5001', name: '玩神电竞' }, { id: '5002', name: '测试服' }] } })
    if (path === '/guild/view') return json({ code: 0, data: { id: u.searchParams.get('guild_id'), name: '玩神电竞', roles: [...roles].map(([role_id, name]) => ({ role_id: Number(role_id), name })) } })
    if (path === '/guild/user-list') {
      if (limited) return json({ code: 429 }, { status: 429, headers: { 'x-rate-limit-reset': '1' } })
      const page = Number(u.searchParams.get('page'))
      return json({ code: 0, data: { items: pages[page - 1] || [], meta: { page, page_total: pages.length, page_size: 50 } } })
    }
    return json({ code: 0, data: {} })
  }
  class WebSocket { send() {} close() { this.onclose?.() } }
  return { fetch, WebSocket, gets }
}
const login = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function readyMembers(api) {
  for (let i = 0; i < 200; i++) {
    const data = await api.get('/admin/kook/members')
    if (data.status !== 'loading') return data
    await wait(10)
  }
  throw new Error('读取成员超时')
}

describe('读取、预览与应用', () => {
  let shop
  afterEach(async () => { await shop?.close() })

  async function start(kook, token = 'test-token-0123456789') {
    shop = await localShop({ kook: { env: token ? { SHOP_KOOK_TOKEN: token } : {}, fetch: kook.fetch, WebSocket: kook.WebSocket } })
    const admin = shop.client()
    await admin.post('/admin/setup', { ...login('owner'), name: '店主' })
    return admin
  }

  it('分页读取全部成员，预览后应用：绑定员工、名册补 ID 和新增，记住服务器并记日志', async () => {
    const kook = fakeKook([
      [member('101', '玩神✨拾壹', ['1']), member('300', 'h5 机器人', [], { bot: true })],
      [member('203', '虎尊', ['7']), member('204', '新顾客', ['4'])],
    ])
    const admin = await start(kook)
    const s = await admin.post('/admin/staff/booster', { name: '拾壹', games: ['df-secret'] })
    await admin.post('/admin/staff/note', { id: s.id, employeeNo: '', internalNote: 'KOOK 原昵称：玩神✨拾壹；KOOK 身份：玩神 ⋆ 魔王' })
    await admin.post('/admin/customers/save', { kookName: '虎尊', kookTag: '𝒗6 ⋆ 玩神', vipFloor: 6, note: '' })

    expect((await admin.get('/admin/kook/members')).status).toBe('idle')
    expect(await admin.post('/admin/kook/members/fetch', { guildId: '5001' })).toEqual({ status: 'loading' })
    const data = await readyMembers(admin)
    expect(data).toMatchObject({ status: 'ready', guildId: '5001', guildName: '玩神电竞', guilds: [{ id: '5001' }, { id: '5002' }] })
    expect(kook.gets.filter((g) => g.startsWith('/guild/user-list'))).toHaveLength(2)
    expect(data.plan.counts.members).toBe(3)
    const row = data.plan.staff.find((r) => r.staffId === s.id)
    expect(row).toMatchObject({ status: 'auto', candidates: [{ id: '101' }] })

    const selection = { fetchedAt: data.fetchedAt, bind: [{ staffId: s.id, kookId: '101' }] }
    const { userId, updatedAt } = data.plan.customers.update[0]
    const update = { kookId: '203', userId, updatedAt, confirmed: true }
    for (const stale of [{ confirmed: false }, { userId: 'other' }, { updatedAt: updatedAt - 1 }, { userId: '', updatedAt: null }]) {
      const res = await admin.request('/admin/kook/members/apply', { method: 'POST', body: { ...selection, customers: [{ ...update, ...stale }] } })
      expect(res.code).toBe(409)
      expect(shop.db.load('customers')[0].kookId).toBe('')
    }
    const result = await admin.post('/admin/kook/members/apply', {
      ...selection, customers: [update, { kookId: '204', userId: '', updatedAt: null }],
    })
    expect(result).toEqual({ bound: 1, staffCreated: 0, created: 1, updated: 1 })
    expect((await admin.get('/admin/staff/list')).find((x) => x.id === s.id).kookId).toBe('101')
    const roster = (await admin.get('/admin/customers/list', {})).list
    expect(roster.map((c) => [c.kookName, c.kookId, c.vipFloor])).toEqual([['虎尊', '203', 6], ['新顾客', '204', 0]])
    expect((await admin.get('/admin/settings')).kook.guildId).toBe('5001')
    const after = await admin.get('/admin/kook/members')
    expect(after.plan.staff.find((r) => r.staffId === s.id).status).toBe('bound')
    expect(after.plan.customers).toMatchObject({ create: [], update: [], same: 2 })
    const log = await admin.get('/admin/audit', { keyword: '同步 KOOK 成员' })
    expect(log.list[0]).toMatchObject({ label: '同步 KOOK 成员（绑定或新建员工、更新名册）', outcome: 200 })
  })

  it('新建员工：不开通登录、绑定 KOOK、专区全选、原昵称进备注；同名账号要选、重复提交被拒', async () => {
    const kook = fakeKook([[member('401', '玩神✨uu', ['8']), member('402', '玩神✨uu', ['8']), member('403', '玩神丶客服✨饼子', ['5']), member('404', '玩神✨Yz', ['2', '3'])]])
    const admin = await start(kook)
    await admin.post('/admin/customers/save', { kookName: '玩神✨Yz', kookTag: '𝒗4 ⋆ 玩大仙', vipFloor: 4, note: '' })
    await admin.post('/admin/kook/members/fetch', {})
    const data = await readyMembers(admin)
    expect(data.plan.newStaff.map((g) => [g.key, g.status])).toEqual([['booster:uu', 'choose'], ['cs:饼子', 'auto'], ['booster:Yz', 'auto']])
    const outside = await admin.request('/admin/kook/members/apply', { method: 'POST', body: { fetchedAt: data.fetchedAt, create: [{ key: 'booster:uu', kookId: '403' }] } })
    expect(outside.code).toBe(409)
    const twice = await admin.request('/admin/kook/members/apply', { method: 'POST', body: { fetchedAt: data.fetchedAt, create: [{ key: 'cs:饼子', kookId: '403' }, { key: 'cs:饼子', kookId: '403' }] } })
    expect(twice.code).toBe(409)

    const result = await admin.post('/admin/kook/members/apply', {
      fetchedAt: data.fetchedAt,
      create: [{ key: 'booster:uu', kookId: '402' }, { key: 'cs:饼子', kookId: '403' }, { key: 'booster:Yz', kookId: '404' }],
      customers: [{ kookId: '404', userId: data.plan.customers.update[0].userId, updatedAt: data.plan.customers.update[0].updatedAt, confirmed: true }],
    })
    expect(result).toEqual({ bound: 0, staffCreated: 3, created: 0, updated: 1 })
    const staff = await admin.get('/admin/staff/list')
    const uu = staff.find((s) => s.name === 'uu')
    expect(uu).toMatchObject({ role: 'booster', kookId: '402', status: 'active' })
    expect(uu.games.length).toBeGreaterThan(0)
    expect(staff.find((s) => s.name === '饼子')).toMatchObject({ role: 'cs', kookId: '403', games: [] })
    expect(staff.find((s) => s.name === 'Yz')).toMatchObject({ role: 'booster', kookId: '404' })
    const sql = shop.db.sql
    expect(sql.prepare("SELECT password_hash FROM staff WHERE kook_id IN ('402','403','404')").all().every((r) => r.password_hash === null)).toBe(true)
    expect(sql.prepare("SELECT rank FROM booster_profiles p JOIN staff s ON s.id = p.staff_id WHERE s.kook_id = '404'").get().rank).toBe('明星')
    expect(sql.prepare("SELECT internal_note FROM staff WHERE kook_id = '402'").get().internal_note).toMatch(/^KOOK 原昵称：玩神✨uu；KOOK 身份：玩神 ⋆ PRO（KOOK 成员同步 \d{4}-\d{2}-\d{2}）$/)
    // 既是打手也是 VIP：名册照样记了 KOOK ID
    expect((await admin.get('/admin/customers/list', {})).list[0]).toMatchObject({ kookName: '玩神✨Yz', kookId: '404', vipFloor: 3 })
    const after = await admin.get('/admin/kook/members')
    // 没选的那个同名账号留在列表里，标明系统里已有
    expect(after.plan.newStaff).toEqual([expect.objectContaining({ key: 'booster:uu', problem: '系统里已有打手「uu」', candidates: [expect.objectContaining({ id: '401' })] })])
    expect(after.plan.staff.filter((r) => r.status === 'bound').map((r) => r.name).sort()).toEqual(['Yz', 'uu', '饼子'])
  })

  it('重新读取后旧预览不能应用；候选外的账号和重复绑定被拒；客服无权使用', async () => {
    const kook = fakeKook([[member('101', '玩神✨拾壹', ['1']), member('102', '拾壹', ['1'])]])
    const admin = await start(kook)
    const s = await admin.post('/admin/staff/booster', { name: '拾壹', games: ['df-secret'] })
    await admin.post('/admin/kook/members/fetch', {})
    const first = await readyMembers(admin)
    expect(first.plan.staff[0]).toMatchObject({ status: 'choose' })
    const bad = await admin.request('/admin/kook/members/apply', { method: 'POST', body: { fetchedAt: first.fetchedAt, bind: [{ staffId: s.id, kookId: '999' }] } })
    expect(bad.code).toBe(409)
    await wait(5)
    await admin.post('/admin/kook/members/fetch', {})
    const second = await readyMembers(admin)
    expect(second.fetchedAt).not.toBe(first.fetchedAt)
    const stale = await admin.request('/admin/kook/members/apply', { method: 'POST', body: { fetchedAt: first.fetchedAt, bind: [] } })
    expect(stale).toMatchObject({ code: 409, message: expect.stringMatching(/过期/) })

    const cs = shop.client()
    const account = login('support')
    await admin.post('/admin/staff/save', { username: 'support', name: '客服', role: 'cs', password: account.password })
    await cs.post('/admin/login', { username: 'support', password: account.password })
    await cs.post('/admin/me/password', { oldPassword: account.password, newPassword: account.password + 'x', confirmPassword: account.password + 'x' })
    expect((await cs.request('/admin/kook/members')).code).toBe(403)
  })

  it('读取失败时给出原因；没有配置令牌时直接提示', async () => {
    const admin = await start(fakeKook([[]], { limited: true }))
    await admin.post('/admin/kook/members/fetch', {})
    const data = await readyMembers(admin)
    expect(data).toMatchObject({ status: 'error', error: expect.stringMatching(/限流/) })
    await shop.close()
    shop = null
    const plain = await start(fakeKook([[]]), '')
    const res = await plain.request('/admin/kook/members/fetch', { method: 'POST', body: {} })
    expect(res).toMatchObject({ code: 409, message: expect.stringMatching(/令牌/) })
  })
})
