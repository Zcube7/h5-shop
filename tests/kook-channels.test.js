import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { labelOf } from '../server/audit-labels.mjs'
import {
  computeChannelMembers,
  fetchGuildMembers,
  loadChannelMembers,
  PERM_ADMIN,
  PERM_DEFAULT_ACCESS,
  PERM_VIEW_CHANNEL,
} from '../server/kook-channels.mjs'
import { localShop } from './local-helpers.js'

const GUILD_ID = '3076809726117191'
const OTHER_GUILD_ID = '9000000000000002'
const CS_CH = '1000000000000001'
const BOOSTER_CH = '1000000000000002'
const VOICE_CH = '1000000000000003'
const CAT_CH = '1000000000000000'
const OTHER_CH = '2000000000000009'

const credentials = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}

function fakeKook() {
  const calls = []
  let userListHits = 0
  let createError = null
  let nextPermError = null
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  const state = {
    overwrites: {
      [CS_CH]: [
        { role_id: 0, allow: 0, deny: PERM_VIEW_CHANNEL },
        { role_id: 2, allow: PERM_VIEW_CHANNEL, deny: 0 },
      ],
      [BOOSTER_CH]: [
        { role_id: 0, allow: 0, deny: PERM_VIEW_CHANNEL },
      ],
    },
    permissionUsers: {
      [CS_CH]: [
        { user: { id: '303', username: 'u303', nickname: '小王', identify_num: '0003', roles: [] }, allow: PERM_DEFAULT_ACCESS, deny: 0 },
        { user: { id: '304', username: 'u304', nickname: '小黑', identify_num: '0004', roles: [2] }, allow: 0, deny: PERM_VIEW_CHANNEL },
      ],
      [BOOSTER_CH]: [
        { user: { id: '305', username: 'u305', nickname: '打手A', identify_num: '0005', roles: [3] }, allow: PERM_DEFAULT_ACCESS, deny: 0 },
      ],
    },
  }

  async function fetch(url, init = {}) {
    const parsed = new URL(url)
    const path = parsed.pathname.replace('/api/v3', '')
    const method = init.method || 'GET'
    const body = method === 'POST' && typeof init.body === 'string' ? JSON.parse(init.body) : null
    calls.push({ method, path, query: Object.fromEntries(parsed.searchParams), body })

    if (path === '/gateway/index') return json({ code: 0, data: { url: 'wss://gateway.test/ws' } })
    if (path === '/user/me') {
      return json({
        code: 0,
        data: { id: '99990001', username: '新助手名字', avatar: 'https://img.kookapp.cn/assets/bot-avatar.png', bot: true },
      })
    }
    if (path === '/guild/list') {
      return json({ code: 0, data: { items: [{ id: GUILD_ID, name: 'Zcube' }, { id: OTHER_GUILD_ID, name: '备用服' }] } })
    }
    if (path === '/guild/view') {
      const gid = parsed.searchParams.get('guild_id')
      if (gid === OTHER_GUILD_ID) {
        return json({ code: 0, data: { id: OTHER_GUILD_ID, name: '备用服', user_id: '301', roles: [], channels: [] } })
      }
      return json({
        code: 0,
        data: {
          id: GUILD_ID,
          name: 'Zcube',
          user_id: '301',
          roles: [
            { role_id: 1, name: '超管', permissions: PERM_ADMIN },
            { role_id: 2, name: '客服组', permissions: 0 },
            { role_id: 3, name: '打手组', permissions: 0 },
          ],
          channels: [
            { id: CAT_CH, name: '测试分组', type: 0, is_category: true, parent_id: '' },
            { id: CS_CH, name: 'kook-客服测试', type: 1, is_category: false, parent_id: CAT_CH, permission_overwrites: state.overwrites[CS_CH] },
            { id: BOOSTER_CH, name: 'kook-打手测试', type: 1, is_category: false, parent_id: CAT_CH, permission_overwrites: state.overwrites[BOOSTER_CH] },
            { id: VOICE_CH, name: '语音开黑房', type: 2, is_category: false, parent_id: CAT_CH, permission_overwrites: [] },
          ],
        },
      })
    }
    if (path === '/channel/view') {
      const tid = parsed.searchParams.get('target_id')
      if (tid === CS_CH) {
        return json({ code: 0, data: { id: CS_CH, name: 'kook-客服测试', guild_id: GUILD_ID, type: 1, permission_overwrites: state.overwrites[CS_CH] } })
      }
      if (tid === BOOSTER_CH) {
        return json({ code: 0, data: { id: BOOSTER_CH, name: 'kook-打手测试', guild_id: GUILD_ID, type: 1, permission_overwrites: state.overwrites[BOOSTER_CH] } })
      }
      if (tid === OTHER_CH) {
        return json({ code: 0, data: { id: OTHER_CH, name: '跨服频道中文名', guild_id: OTHER_GUILD_ID, type: 1, permission_overwrites: [] } })
      }
      return json({ code: 40000, message: '频道不存在' }, 400)
    }
    if (path === '/channel-role/index') {
      const cid = parsed.searchParams.get('channel_id')
      return json({
        code: 0,
        data: {
          permission_overwrites: state.overwrites[cid] || [],
          permission_users: state.permissionUsers[cid] || [],
          permission_sync: 0,
        },
      })
    }
    if (path === '/guild/user-list') {
      userListHits += 1
      return json({
        code: 0,
        data: {
          meta: { page: 1, page_total: 1 },
          items: [
            { id: '301', username: 'owner', nickname: '服主', identify_num: '0001', roles: [] },
            { id: '302', username: 'csrole', nickname: '客服角色成员', identify_num: '0002', roles: [2] },
            { id: '303', username: 'u303', nickname: '小王', identify_num: '0003', roles: [] },
            { id: '304', username: 'u304', nickname: '小黑', identify_num: '0004', roles: [2] },
            { id: '305', username: 'u305', nickname: '打手A', identify_num: '0005', roles: [3] },
            { id: '306', username: 'u306', nickname: '打手B', identify_num: '0006', roles: [3] },
            { id: '999', username: 'bot', nickname: '机器人', identify_num: '9999', roles: [], bot: true },
          ],
        },
      })
    }
    if (path === '/channel-role/create') {
      if (nextPermError) {
        const err = nextPermError
        nextPermError = null
        return err()
      }
      if (createError) {
        const err = createError
        createError = null
        return err()
      }
      const list = state.permissionUsers[body.channel_id] || []
      if (!list.some((u) => String(u.user?.id) === String(body.value))) {
        list.push({ user: { id: String(body.value), username: 'u' + body.value, nickname: '成员' + body.value, identify_num: '0000' }, allow: 0, deny: 0 })
        state.permissionUsers[body.channel_id] = list
      }
      return json({ code: 0, data: { channel_id: body.channel_id } })
    }
    if (path === '/channel-role/update') {
      if (nextPermError) {
        const err = nextPermError
        nextPermError = null
        return err()
      }
      const list = state.permissionUsers[body.channel_id] || []
      const item = list.find((u) => String(u.user?.id) === String(body.value))
      if (item) {
        item.allow = Number(body.allow || 0)
        item.deny = Number(body.deny || 0)
      }
      return json({ code: 0, data: { channel_id: body.channel_id } })
    }
    if (path === '/channel-role/delete') {
      if (nextPermError) {
        const err = nextPermError
        nextPermError = null
        return err()
      }
      const list = state.permissionUsers[body.channel_id] || []
      state.permissionUsers[body.channel_id] = list.filter((u) => String(u.user?.id) !== String(body.value))
      return json({ code: 0, data: {} })
    }
    return json({ code: 0, data: {} })
  }

  class WebSocket {
    close() {}
  }

  return {
    calls,
    fetch,
    WebSocket,
    userListHits: () => userListHits,
    failCreateOnce: (fn) => { createError = fn },
    failPermOnce: (fn) => { nextPermError = fn },
  }
}

describe('computeChannelMembers 权限计算', () => {
  const guildView = {
    user_id: '1',
    roles: [
      { role_id: 10, name: '管理员', permissions: PERM_ADMIN },
      { role_id: 20, name: '客服角色', permissions: 0 },
      { role_id: 30, name: '受限角色', permissions: 0 },
    ],
  }
  const rawMembers = [
    { id: '1', nickname: '服主', username: 'owner', identify_num: '0001', roles: [] },
    { id: '2', nickname: '群管', username: 'admin', identify_num: '0002', roles: [10] },
    { id: '3', nickname: '客服甲', username: 'cs', identify_num: '0003', roles: [20] },
    { id: '4', nickname: '特邀打手', username: 'b1', identify_num: '0004', roles: [] },
    { id: '5', nickname: '被禁客服', username: 'cs2', identify_num: '0005', roles: [20] },
    { id: '6', nickname: '普通成员', username: 'm6', identify_num: '0006', roles: [] },
    { id: '7', nickname: '拒看角色成员', username: 'm7', identify_num: '0007', roles: [30] },
    { id: '8', nickname: '机器人', username: 'bot', identify_num: '0008', roles: [10], bot: true },
  ]
  const staff = [
    { id: 's-admin', name: '店主', role: 'admin', status: 'active', kookId: '1' },
    { id: 's-cs1', name: '客服A', role: 'cs', status: 'active', kookId: '3' },
    { id: 's-cs2', name: '客服B', role: 'cs', status: 'active', kookId: '5' },
    { id: 's-cs3', name: '客服C', role: 'cs', status: 'active', kookId: '' },
    { id: 's-cs4', name: '离职客服', role: 'cs', status: 'disabled', kookId: '6' },
    { id: 's-b1', name: '打手A', role: 'booster', status: 'active', kookId: '4', profile: { rank: '魔王' } },
    { id: 's-b2', name: '打手B', role: 'booster', status: 'active', kookId: '9999', profile: { rank: '明星' } },
  ]

  it('私密频道正确计算服主/管理员/角色/个人覆盖与拒绝列表，忽略机器人', () => {
    const res = computeChannelMembers({
      channel: { id: CS_CH, name: 'kook-客服测试', guildId: GUILD_ID, guildName: 'Zcube' },
      overwrites: [
        { role_id: 0, allow: 0, deny: PERM_VIEW_CHANNEL },
        { role_id: 20, allow: PERM_VIEW_CHANNEL, deny: 0 },
      ],
      permissionUsers: [
        { user: { id: '4' }, allow: PERM_DEFAULT_ACCESS, deny: 0 },
        { user: { id: '5' }, allow: 0, deny: PERM_VIEW_CHANNEL },
      ],
      guildView,
      rawMembers,
      staff,
      kind: 'cs',
    })

    expect(res.channel.isPrivate).toBe(true)
    expect(res.channelMembers.map((m) => [m.id, m.source])).toEqual([
      ['4', 'user'],
      ['1', 'owner'],
      ['3', 'role'],
      ['2', 'admin'],
    ])
    expect(res.deniedMembers.map((m) => [m.id, m.source])).toEqual([['5', 'user_deny']])
    expect(res.otherMembers.map((m) => m.id)).toEqual(['7', '6'])
    expect(res.roleOverwrites).toEqual([
      { roleId: '0', roleName: '@全体成员', allowView: false, denyView: true },
      { roleId: '20', roleName: '客服角色', allowView: true, denyView: false },
    ])
    expect(res.staff.map((s) => [s.id, s.inChannel, s.access])).toEqual([
      ['s-admin', true, 'allowed'],
      ['s-cs1', true, 'allowed'],
      ['s-cs2', false, 'denied'],
      ['s-cs3', false, 'unlinked'],
    ])
    expect(res.counts).toEqual({
      inChannel: 4,
      denied: 1,
      guildTotal: 7,
      staffTotal: 4,
      staffBound: 3,
      staffInChannel: 2,
    })
  })

  it('公开频道默认所有人可见，按角色拒看和个人拒看排除', () => {
    const res = computeChannelMembers({
      channel: { id: BOOSTER_CH, name: '公开大厅', guildId: GUILD_ID, guildName: 'Zcube' },
      overwrites: [
        { role_id: 0, allow: 0, deny: 0 },
        { role_id: 30, allow: 0, deny: PERM_VIEW_CHANNEL },
      ],
      permissionUsers: [
        { user: { id: '5' }, allow: 0, deny: PERM_VIEW_CHANNEL },
      ],
      guildView,
      rawMembers,
      staff,
      kind: 'booster',
    })

    expect(res.channel.isPrivate).toBe(false)
    expect(res.channelMembers.map((m) => m.id).sort()).toEqual(['1', '2', '3', '4', '6'])
    expect(res.deniedMembers.map((m) => m.id)).toEqual(['5'])
    expect(res.otherMembers.map((m) => [m.id, m.source])).toEqual([['7', 'role_deny']])
    expect(res.staff.map((s) => [s.id, s.inChannel, s.access])).toEqual([
      ['s-b1', true, 'allowed'],
      ['s-b2', false, 'away'],
    ])
  })
})

describe('KOOK 频道名称与人员管理接口', () => {
  let shop
  afterEach(async () => { await shop?.close() })

  it('读取频道列表与机器人资料、管理频道成员、保存中文名、处理 403 与权限隔离', async () => {
    const kook = fakeKook()
    shop = await localShop({
      kook: { env: { SHOP_KOOK_TOKEN: 'bot-token-for-channels' }, fetch: kook.fetch, WebSocket: kook.WebSocket },
    })
    const admin = shop.client()
    await admin.post('/admin/setup', { ...credentials('admin1'), name: '店主' })

    const csCred = credentials('cs1')
    await admin.post('/admin/staff/save', { ...csCred, name: '客服小李', role: 'cs', games: [] })
    const b1Cred = credentials('booster1')
    const b1Staff = await admin.post('/admin/staff/save', { ...b1Cred, name: '阿风', role: 'booster', profile: { rank: '魔王' }, games: ['df-secret'] })
    const b2Cred = credentials('booster2')
    const b2 = await admin.post('/admin/staff/save', { ...b2Cred, name: '阿浪', role: 'booster', profile: { rank: '明星' }, games: ['df-secret'] })

    await admin.post('/admin/staff/kook', { id: b1Staff.id, kookId: '305' })

    // 1. 拉取频道列表与跨服频道名解析 + 机器人头像昵称
    const chRes = await admin.get('/admin/kook/channels', { channelIds: `${CS_CH},${OTHER_CH}` })
    expect(chRes.guildId).toBe(GUILD_ID)
    expect(chRes.guildName).toBe('Zcube')
    expect(chRes.channels.map((c) => [c.id, c.name, c.parentName, c.isPrivate])).toEqual([
      [CS_CH, 'kook-客服测试', '测试分组', true],
      [BOOSTER_CH, 'kook-打手测试', '测试分组', true],
    ])
    expect(chRes.resolved[CS_CH].name).toBe('kook-客服测试')
    expect(chRes.resolved[OTHER_CH]).toMatchObject({ id: OTHER_CH, name: '跨服频道中文名', guildName: '备用服' })
    expect(chRes.bot).toEqual({
      id: '99990001',
      username: '新助手名字',
      avatar: 'https://img.kookapp.cn/assets/bot-avatar.png',
    })

    // 2. 保存设置中的频道 ID 与中文名；清空 ID 自动清空中文名；校验超长名称
    const saved = await admin.post('/admin/settings', {
      kook: {
        enabled: true,
        csChannelId: CS_CH,
        csChannelName: 'kook-客服测试',
        boosterChannelId: BOOSTER_CH,
        boosterChannelName: 'kook-打手测试',
      },
    })
    expect(saved.kook).toMatchObject({
      csChannelId: CS_CH,
      csChannelName: 'kook-客服测试',
      boosterChannelId: BOOSTER_CH,
      boosterChannelName: 'kook-打手测试',
    })
    const tooLong = await admin.request('/admin/settings', { method: 'POST', body: { kook: { csChannelName: '字'.repeat(61) } } })
    expect(tooLong.code).toBe(400)
    const cleared = await admin.post('/admin/settings', { kook: { enabled: false, csChannelId: '', boosterChannelId: BOOSTER_CH } })
    expect(cleared.kook.csChannelName).toBe('')
    expect(cleared.kook.boosterChannelName).toBe('kook-打手测试')

    // 3. 查询打手频道成员：第一次走 KOOK 接口，第二次命中 10 分钟缓存，refresh=1 强制重新拉取
    const m1 = await admin.get('/admin/kook/channel/members', { channelId: BOOSTER_CH, kind: 'booster' })
    expect(m1.channel).toMatchObject({ id: BOOSTER_CH, name: 'kook-打手测试', isPrivate: true })
    expect(m1.channelMembers.map((m) => [m.id, m.source])).toEqual([['305', 'user'], ['301', 'owner']])
    expect(m1.staff.map((s) => [s.id, s.inChannel, s.access])).toEqual([
      [b1Staff.id, true, 'allowed'],
      [b2.id, false, 'unlinked'],
    ])
    expect(kook.userListHits()).toBe(1)

    await admin.get('/admin/kook/channel/members', { channelId: BOOSTER_CH, kind: 'booster' })
    expect(kook.userListHits()).toBe(1)
    await admin.get('/admin/kook/channel/members', { channelId: BOOSTER_CH, kind: 'booster', refresh: '1' })
    expect(kook.userListHits()).toBe(2)

    // 4. 拉人进频道（包括 create 返回 400 已存在时仍能继续 update）
    await admin.post('/admin/kook/channel/user', { channelId: BOOSTER_CH, userId: '306', action: 'allow' })
    const m2 = await admin.get('/admin/kook/channel/members', { channelId: BOOSTER_CH, kind: 'booster' })
    expect(m2.channelMembers.some((m) => m.id === '306' && m.source === 'user')).toBe(true)

    kook.failCreateOnce(() => new Response(JSON.stringify({ code: 40000, message: '已存在' }), { status: 400, headers: { 'Content-Type': 'application/json' } }))
    await admin.post('/admin/kook/channel/user', { channelId: BOOSTER_CH, userId: '306', action: 'deny' })
    const m3 = await admin.get('/admin/kook/channel/members', { channelId: BOOSTER_CH, kind: 'booster' })
    expect(m3.deniedMembers.some((m) => m.id === '306' && m.source === 'user_deny')).toBe(true)

    await admin.post('/admin/kook/channel/user', { channelId: BOOSTER_CH, userId: '306', action: 'remove' })
    const m4 = await admin.get('/admin/kook/channel/members', { channelId: BOOSTER_CH, kind: 'booster' })
    expect(m4.otherMembers.some((m) => m.id === '306')).toBe(true)

    // 5. KOOK 返回 40300 时，给出明确权限提示且不把派单机器人整条暂停
    kook.failPermOnce(() => new Response(JSON.stringify({ code: 40300, message: 'missing permission' }), { status: 403, headers: { 'Content-Type': 'application/json' } }))
    const permDenied = await admin.request('/admin/kook/channel/user', {
      method: 'POST',
      body: { channelId: BOOSTER_CH, userId: '306', action: 'allow' },
    })
    expect(permDenied.code).toBe(403)
    expect(permDenied.message).toContain('管理角色权限')
    const status = await admin.get('/admin/kook/status')
    expect(status.paused).toBe('')

    // 6. 审计日志中文文案
    expect(labelOf('POST /admin/kook/channel/user')).toBe('调整 KOOK 频道成员权限')
    const audit = await admin.get('/admin/audit', { category: 'operation' })
    expect(audit.list.some((item) => item.label === '调整 KOOK 频道成员权限')).toBe(true)

    // 7. 仅管理员可调用
    const cs = shop.client()
    await cs.post('/admin/login', csCred)
    await cs.post('/admin/me/password', { oldPassword: csCred.password, newPassword: randomUUID() })
    const booster = shop.client()
    await booster.post('/admin/login', b1Cred)
    await booster.post('/admin/me/password', { oldPassword: b1Cred.password, newPassword: randomUUID() })
    const buyer = shop.client()
    await buyer.post('/auth/register', credentials('buyer1'))
    const guest = shop.client()

    for (const [client, code] of [[cs, 403], [booster, 403], [buyer, 401], [guest, 401]]) {
      expect((await client.request('/admin/kook/channels')).code).toBe(code)
      expect((await client.request('/admin/kook/channel/members?channelId=' + BOOSTER_CH)).code).toBe(code)
      expect((await client.request('/admin/kook/channel/user', {
        method: 'POST',
        body: { channelId: BOOSTER_CH, userId: '306', action: 'allow' },
      })).code).toBe(code)
    }
  }, 30000)
})

// 假 KOOK：按页返回成员，记录每个请求和同时在途的请求数。delay 模拟网络耗时。
function fakeGuild({ members = 250, delay = 5 } = {}) {
  const log = []
  let active = 0
  let peak = 0
  let total = members
  const get = async (path, q = {}) => {
    log.push([path, q.page ?? null, q.page_size ?? null])
    active += 1
    peak = Math.max(peak, active)
    await new Promise((r) => setTimeout(r, delay))
    active -= 1
    if (path === '/channel/view') return { id: q.target_id, name: '派单测试-打手', guild_id: 'g1', permission_overwrites: [] }
    if (path === '/channel-role/index') return { permission_overwrites: [], permission_users: [] }
    if (path === '/guild/view') return { id: 'g1', name: '测试服', user_id: 'u1', roles: [] }
    if (path === '/guild/user-list') {
      const size = Number(q.page_size)
      const page = Number(q.page)
      const items = Array.from({ length: total }, (_, i) => ({ id: String(i + 1), username: 'u' + (i + 1), nickname: '成员' + (i + 1), identify_num: '0001', roles: [] }))
        .slice((page - 1) * size, page * size)
      return { meta: { page, page_total: Math.ceil(total / size) }, items }
    }
    throw new Error('未模拟的接口 ' + path)
  }
  return { call: { get }, log, peak: () => peak, setMembers: (n) => { total = n } }
}

describe('服务器成员名单的拉取和缓存', () => {
  it('每页 100 人，资料和第一页同时请求，其余页最多 3 页并发，并按 ID 去重', async () => {
    const kook = fakeGuild({ members: 885 })
    const { guildView, rawMembers } = await fetchGuildMembers(kook.call, 'g1')
    expect(guildView.name).toBe('测试服')
    expect(rawMembers).toHaveLength(885)
    expect(new Set(rawMembers.map((m) => m.id)).size).toBe(885)
    const pages = kook.log.filter(([p]) => p === '/guild/user-list')
    expect(pages).toHaveLength(9)
    expect(pages.every(([, , size]) => size === 100)).toBe(true)
    expect(kook.peak()).toBeLessThanOrEqual(3)
    expect(kook.peak()).toBeGreaterThan(1)
  })

  it('只有一页时不再翻页', async () => {
    const kook = fakeGuild({ members: 40 })
    const { rawMembers } = await fetchGuildMembers(kook.call, 'g1')
    expect(rawMembers).toHaveLength(40)
    expect(kook.log.filter(([p]) => p === '/guild/user-list')).toHaveLength(1)
  })

  it('10 分钟内用缓存；过期后先返回旧名单并在后台更新；超过 1 小时的旧名单等拉完再返回', async () => {
    const kook = fakeGuild({ members: 120 })
    const cache = new Map()
    let clock = 1_000_000
    const now = () => clock
    const load = (refresh = false) => loadChannelMembers(kook.call, { channelId: 'c1', cache, now, refresh })
    const userLists = () => kook.log.filter(([p]) => p === '/guild/user-list').length

    await load()
    expect(userLists()).toBe(2)
    expect(cache.get('g1').rawMembers).toHaveLength(120)

    clock += 9 * 60e3
    await load()
    expect(userLists()).toBe(2)

    // 过期：这次仍用旧名单（120 人），后台更新成 130 人。
    kook.setMembers(130)
    clock += 2 * 60e3
    await load()
    expect(cache.get('g1').rawMembers).toHaveLength(120) // 这次没有等后台拉取
    await vi.waitFor(() => expect(cache.get('g1').rawMembers).toHaveLength(130))
    expect(userLists()).toBe(4)

    // 超过 1 小时：等新名单拉完再返回。
    kook.setMembers(140)
    clock += 61 * 60e3
    await load()
    expect(cache.get('g1').rawMembers).toHaveLength(140)

    // 手动刷新：总是重新拉取。
    kook.setMembers(150)
    await load(true)
    expect(cache.get('g1').rawMembers).toHaveLength(150)
  })

  it('同时打开多个频道时同一服务器只拉一次名单', async () => {
    const kook = fakeGuild({ members: 120 })
    const cache = new Map()
    await Promise.all([
      loadChannelMembers(kook.call, { channelId: 'c1', cache }),
      loadChannelMembers(kook.call, { channelId: 'c2', cache }),
    ])
    expect(kook.log.filter(([p]) => p === '/guild/view')).toHaveLength(1)
    expect(kook.log.filter(([p]) => p === '/guild/user-list')).toHaveLength(2)
  })

  it('频道资料和频道权限同时请求，读不到权限时退回频道资料里的权限', async () => {
    const kook = fakeGuild({ members: 10, delay: 20 })
    const get = kook.call.get
    kook.call.get = (path, q) => path === '/channel-role/index' ? Promise.reject(new Error('无权限')) : get(path, q)
    const res = await loadChannelMembers(kook.call, { channelId: 'c1', cache: new Map() })
    expect(res.channel).toMatchObject({ id: 'c1', name: '派单测试-打手', guildId: 'g1' })
  })
})
