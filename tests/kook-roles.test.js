import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { labelOf } from '../server/audit-labels.mjs'
import { SCHEMA_VERSION } from '../server/database.mjs'
import { startServer } from '../server/index.mjs'
import { suggestRoleMapping } from '../server/kook-roles.mjs'
import { servicePrice } from '../src/constants/vip.js'
import { DEFAULT_SETTINGS } from '../src/mock/seed.js'
import { withSettingsBase } from '../src/utils/settingsPatch.js'
import { localShop } from './local-helpers.js'

const GUILD_ID = '3076809726117191'
const CS_CH = '9100000001'
const BOOSTER_CH = '9100000002'

const ROLES = {
  ADMIN: 10,
  CS: 20,
  AFTERSALE: 21,
  BOOSTER_BASE: 30,
  STAR: 101,
  DEMON: 102,
  PRO: 103,
  TOP: 104,
  TECH_S: 105,
  TECH_A: 106,
  FUN: 107,
  BANBAN: 200,
  V1: 201,
  V2: 202,
  V3: 203,
  V4: 204,
  V5: 205,
  V6: 206,
}

const credentials = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}
const idem = () => ({ 'Idempotency-Key': randomUUID() })

function fakeKook() {
  const grants = []
  const revokes = []
  const channelDeletes = []
  const dms = []
  const calls = []
  const hooks = new Map() // path -> Array<() => Response | null>

  const members = new Map([
    ['8001', { id: '8001', username: 'boss1', nickname: '老板一号', identify_num: '0001', roles: [ROLES.BANBAN] }],
    ['8002', { id: '8002', username: 'boss2', nickname: '新客无ID', identify_num: '0002', roles: [] }],
    ['8003', { id: '8003', username: 'boss3', nickname: '保底三号', identify_num: '0003', roles: [ROLES.V3] }],
    ['7001', { id: '7001', username: 'booster_a', nickname: '打手阿风', identify_num: '1001', roles: [ROLES.PRO, ROLES.BOOSTER_BASE, ROLES.V3] }],
    ['7002', { id: '7002', username: 'cs_a', nickname: '客服小美', identify_num: '1002', roles: [ROLES.CS, ROLES.AFTERSALE] }],
    ['6001', { id: '6001', username: 'owner_k', nickname: '店主', identify_num: '9999', roles: [ROLES.ADMIN] }],
  ])

  const channelUsers = {
    [CS_CH]: new Set(['7001', '7002']),
    [BOOSTER_CH]: new Set(['7001']),
  }

  const json = (body, status = 200, extraHeaders = {}) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', ...extraHeaders },
    })

  function injectOnce(path, fn) {
    if (!hooks.has(path)) hooks.set(path, [])
    hooks.get(path).push(fn)
  }

  async function fetch(url, init = {}) {
    const parsed = new URL(url)
    const path = parsed.pathname.replace('/api/v3', '')
    const method = init.method || 'GET'
    const body = method === 'POST' && typeof init.body === 'string' ? JSON.parse(init.body) : null
    calls.push({ method, path, query: Object.fromEntries(parsed.searchParams), body })

    const queue = hooks.get(path)
    if (queue?.length) {
      const fn = queue.shift()
      const res = fn(body, parsed)
      if (res) return res
    }

    if (path === '/gateway/index') return json({ code: 0, data: { url: 'wss://gateway.test/ws' } })
    if (path === '/user/me') {
      return json({
        code: 0,
        data: { id: '99990001', username: '玩神小助手', avatar: 'https://img.kookapp.cn/assets/bot.png', bot: true },
      })
    }
    if (path === '/guild/list') {
      return json({ code: 0, data: { items: [{ id: GUILD_ID, name: '玩神电竞' }] } })
    }
    if (path === '/guild/view') {
      return json({
        code: 0,
        data: {
          id: GUILD_ID,
          name: '玩神电竞',
          user_id: '6001',
          roles: [
            { role_id: 0, name: '@全体成员', color: 0, position: 0, permissions: 0 },
            { role_id: ROLES.ADMIN, name: '管理员', color: 0xff5722, position: 20, permissions: 1 },
            { role_id: ROLES.CS, name: '玩神 ⋆ 客服', color: 0x3b82f6, position: 19, permissions: 0 },
            { role_id: ROLES.AFTERSALE, name: '售后专员', color: 0x6366f1, position: 18, permissions: 0 },
            { role_id: ROLES.BOOSTER_BASE, name: '打手组', color: 0x10b981, position: 17, permissions: 0 },
            { role_id: ROLES.STAR, name: '玩神 ⋆ 明星', color: 0xf59e0b, position: 16, permissions: 0 },
            { role_id: ROLES.DEMON, name: '玩神 ⋆ 魔王', color: 0xec4899, position: 15, permissions: 0 },
            { role_id: ROLES.PRO, name: '玩神 ⋆ PRO', color: 0x8b5cf6, position: 14, permissions: 0 },
            { role_id: ROLES.TOP, name: '玩神 ⋆ 顶级', color: 0x06b6d4, position: 13, permissions: 0 },
            { role_id: ROLES.TECH_S, name: '玩神 ⋆ 技术S', color: 0x22c55e, position: 12, permissions: 0 },
            { role_id: ROLES.TECH_A, name: '玩神 ⋆ 技术A', color: 0x84cc16, position: 11, permissions: 0 },
            { role_id: ROLES.FUN, name: '玩神 ⋆ 娱乐', color: 0x64748b, position: 10, permissions: 0 },
            { role_id: ROLES.V6, name: '𝒗6', color: 0x993b25, position: 7, permissions: 0 },
            { role_id: ROLES.V5, name: '𝒗5', color: 0xba4272, position: 6, permissions: 0 },
            { role_id: ROLES.V4, name: '𝒗4', color: 0x6060bd, position: 5, permissions: 0 },
            { role_id: ROLES.V3, name: '𝒗3', color: 0x9b59b6, position: 4, permissions: 0 },
            { role_id: ROLES.V2, name: '𝒗2', color: 0xb9700b, position: 3, permissions: 0 },
            { role_id: ROLES.V1, name: '𝒗1', color: 0x409eff, position: 2, permissions: 0 },
            { role_id: ROLES.BANBAN, name: '玩神 ⋆ 板板', color: 0x909399, position: 1, permissions: 0 },
          ],
          channels: [
            { id: CS_CH, name: '派单-客服', type: 1, is_category: false, parent_id: '', permission_overwrites: [] },
            { id: BOOSTER_CH, name: '派单-打手', type: 1, is_category: false, parent_id: '', permission_overwrites: [] },
          ],
        },
      })
    }
    if (path === '/guild/user-list') {
      return json({
        code: 0,
        data: {
          meta: { page: 1, page_total: 1 },
          items: [...members.values()],
        },
      })
    }
    if (path === '/user/view') {
      const uid = parsed.searchParams.get('user_id')
      const m = members.get(uid)
      if (!m) return json({ code: 40000, message: '用户不存在' }, 400)
      return json({ code: 0, data: { ...m, roles: [...m.roles] } })
    }
    if (path === '/guild-role/grant') {
      grants.push(body)
      const m = members.get(String(body.user_id))
      if (m && !m.roles.includes(Number(body.role_id))) m.roles.push(Number(body.role_id))
      return json({ code: 0, data: { user_id: body.user_id, guild_id: body.guild_id, roles: m?.roles || [] } })
    }
    if (path === '/guild-role/revoke') {
      revokes.push(body)
      const m = members.get(String(body.user_id))
      if (m) m.roles = m.roles.filter((r) => r !== Number(body.role_id))
      return json({ code: 0, data: { user_id: body.user_id, guild_id: body.guild_id, roles: m?.roles || [] } })
    }
    if (path === '/channel-role/delete') {
      channelDeletes.push(body)
      channelUsers[body.channel_id]?.delete(String(body.value))
      return json({ code: 0, data: {} })
    }
    if (path === '/direct-message/create') {
      dms.push(body)
      return json({ code: 0, data: { msg_id: 'dm-' + dms.length } })
    }
    if (path === '/message/create') {
      return json({ code: 0, data: { msg_id: 'msg-' + calls.length } })
    }
    return json({ code: 0, data: {} })
  }

  class WebSocket {
    send() {}
    close() { this.onclose?.() }
  }

  return {
    fetch,
    WebSocket,
    grants,
    revokes,
    channelDeletes,
    dms,
    calls,
    members,
    channelUsers,
    injectOnce,
    json,
  }
}

const FULL_ROLE_MAPPING = {
  roleSyncEnabled: true,
  roleGuildId: GUILD_ID,
  csChannelId: CS_CH,
  boosterChannelId: BOOSTER_CH,
  vipRoleIds: {
    0: String(ROLES.BANBAN),
    1: String(ROLES.V1),
    2: String(ROLES.V2),
    3: String(ROLES.V3),
    4: String(ROLES.V4),
    5: String(ROLES.V5),
    6: String(ROLES.V6),
  },
  boosterRoleIds: {
    明星: String(ROLES.STAR),
    魔王: String(ROLES.DEMON),
    PRO: String(ROLES.PRO),
    顶级: String(ROLES.TOP),
    技术S: String(ROLES.TECH_S),
    技术A: String(ROLES.TECH_A),
    娱乐: String(ROLES.FUN),
  },
  csRoleId: String(ROLES.CS),
  extraStaffRoleIds: [String(ROLES.AFTERSALE), String(ROLES.BOOSTER_BASE)],
}

describe('KOOK 角色识别建议 suggestRoleMapping', () => {
  it('准确识别玩神电竞及通用命名的 VIP、板板、打手等级、客服与附加员工组', () => {
    expect(suggestRoleMapping('𝒗3')).toEqual({ group: 'vip', level: 3 })
    expect(suggestRoleMapping('VIP6')).toEqual({ group: 'vip', level: 6 })
    expect(suggestRoleMapping('玩神 ⋆ 板板')).toEqual({ group: 'vip', level: 0 })
    expect(suggestRoleMapping('板板')).toEqual({ group: 'vip', level: 0 })
    expect(suggestRoleMapping('玩神 ⋆ 魔王')).toEqual({ group: 'booster', rank: '魔王' })
    expect(suggestRoleMapping('技术S')).toEqual({ group: 'booster', rank: '技术S' })
    expect(suggestRoleMapping('玩神 ⋆ 客服')).toEqual({ group: 'cs' })
    expect(suggestRoleMapping('售后专员')).toEqual({ group: 'extraStaff' })
    expect(suggestRoleMapping('打手组')).toEqual({ group: 'extraStaff' })
    expect(suggestRoleMapping('无关闲聊组')).toBeNull()
  })
})

describe('顾客 VIP 头衔与员工权限双向自动同步', () => {
  let shop
  afterEach(async () => {
    await shop?.close()
    shop = null
  })

  async function bootShop({ thresholds = [10000, 30000, 50000, 100000, 200000, 500000] } = {}) {
    const kook = fakeKook()
    shop = await localShop({
      kook: { env: { SHOP_KOOK_TOKEN: 'bot-token-role-sync-01', SHOP_KOOK_STATS: 'off' }, fetch: kook.fetch, WebSocket: kook.WebSocket },
    })
    const admin = shop.client()
    await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
    const me = await admin.get('/admin/me')
    await admin.post('/admin/staff/kook', { id: me.id, kookId: '6001' })

    async function makeEmployee(username, name, role, kookId = '', rank = '') {
      const password = randomUUID()
      const client = shop.client()
      const created = await admin.post('/admin/staff/save', { username, name, role, password, games: ['df-top'] })
      await client.post('/admin/login', { username, password })
      await client.post('/admin/me/password', { oldPassword: password, newPassword: randomUUID() })
      if (role === 'booster') {
        if (rank) await admin.post('/admin/staff/booster', { id: created.id, rank, online: true, games: ['df-top'] })
        else await client.post('/admin/me/status', { online: true })
      }
      if (kookId) await admin.post('/admin/staff/kook', { id: created.id, kookId })
      return { client, id: created.id, name }
    }

    const cs = await makeEmployee('cs_one', '客服小美', 'cs', '7002')
    const booster = await makeEmployee('booster_one', '阿风', 'booster', '7001', 'PRO')

    await admin.post('/admin/settings', withSettingsBase({
      vipThresholds: thresholds,
      kook: FULL_ROLE_MAPPING,
    }, await admin.get('/admin/settings')))

    return { kook, admin, cs, booster }
  }

  async function completeAssistedOrder({ admin, cs, booster }, { customerId, kookName, quantity = 1 }) {
    const quote = await cs.client.get('/admin/assisted/quote', {
      goodsId: 'top-02',
      ...(customerId != null ? { customerId } : {}),
    })
    const opt = quote.options.find((x) => x.id === 'p11')
    const unitPrice = servicePrice(opt).price
    const created = await cs.client.post(
      '/admin/orders/create',
      {
        ...(customerId != null ? { customerId } : { kookName }),
        goodsId: 'top-02',
        optionId: 'p11',
        quantity,
        expectedAmount: unitPrice * quantity,
        form: ['PC 国服'],
        gameId: 'gid-1',
        teamCode: 'team-1',
      },
      idem(),
    )
    let detail = await cs.client.get('/admin/orders/detail', { id: created.id })
    detail = await cs.client.post(
      '/admin/orders/dispatch',
      {
        orderId: created.id,
        boosterIds: [booster.id],
        note: '',
        expectedAssignment: { status: detail.status, ids: [], stateAt: detail.stateAt },
        version: detail.version,
      },
      idem(),
    )
    const bView = await booster.client.get('/admin/booster/order', { id: created.id })
    await booster.client.post('/admin/booster/accept', { orderId: created.id, version: bView.version }, idem())
    detail = await cs.client.get('/admin/orders/detail', { id: created.id })
    detail = await cs.client.post(
      '/admin/orders/start',
      {
        orderId: created.id,
        expectedAssignment: { status: detail.status, ids: [booster.id], stateAt: detail.stateAt },
        version: detail.version,
      },
      idem(),
    )
    return {
      orderId: created.id,
      amount: created.amount,
      reportAndConfirm: async () => {
        const bServing = await booster.client.get('/admin/booster/order', { id: created.id })
        await booster.client.post(
          '/admin/booster/report',
          { orderId: created.id, text: '陪玩服务顺利完成', images: [], version: bServing.version },
          idem(),
        )
        const confirming = await admin.get('/admin/orders/detail', { id: created.id })
        return admin.post('/admin/orders/confirm', { orderId: created.id, version: confirming.version }, idem())
      },
    }
  }

  it('读取服务器角色列表（排除 @全体成员）、校验映射冲突与权限隔离', async () => {
    const { admin, cs, booster } = await bootShop()

    const res = await admin.get('/admin/kook/roles')
    expect(res.guildId).toBe(GUILD_ID)
    expect(res.guildName).toBe('玩神电竞')
    expect(res.roles.some((r) => r.id === '0')).toBe(false)
    expect(res.roles.find((r) => r.id === String(ROLES.V3))).toMatchObject({
      name: '𝒗3',
      suggested: { group: 'vip', level: 3 },
    })
    expect(res.roles.find((r) => r.id === String(ROLES.DEMON))).toMatchObject({
      name: '玩神 ⋆ 魔王',
      suggested: { group: 'booster', rank: '魔王' },
    })
    expect(res.bot?.username).toBe('玩神小助手')

    // 校验：开启同步必须填服务器 ID、不能填 0、不同 VIP 不能重复、VIP 与员工不能混用同一角色 ID
    expect((await admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { roleSyncEnabled: true, roleGuildId: '' } },
    })).code).toBe(400)

    expect((await admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { vipRoleIds: { 1: '0' } } },
    })).code).toBe(400)

    expect((await admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { vipRoleIds: { 1: '555', 2: '555' } } },
    })).code).toBe(400)

    expect((await admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { vipRoleIds: { 1: String(ROLES.PRO) } } },
    })).code).toBe(400)

    // 权限隔离：客服、打手、未登录均不可访问
    const guest = shop.client()
    for (const [c, code] of [[cs.client, 403], [booster.client, 403], [guest, 401]]) {
      expect((await c.request('/admin/kook/roles')).code).toBe(code)
      expect((await c.request('/admin/kook/role-sync/records')).code).toBe(code)
      expect((await c.request('/admin/kook/role-sync/test', { method: 'POST', body: { kind: 'vip', userId: '8001' } })).code).toBe(code)
    }
  }, 30000)

  it('订单首次确认完成触发顾客 VIP 升级：授予新身份组、移除旧身份组并发升级贺卡；开工前不提前触发，售后驳回不重复发', async () => {
    // top-02 p11 约 2600+ 元：设门槛 VIP1=500元, VIP2=1500元, VIP3=2000元, VIP4=5000元，使单笔结算正好升入 VIP3
    const thresholds = [50000, 150000, 200000, 500000, 800000, 1200000]
    const ctx = await bootShop({ thresholds })
    const { kook, admin, cs } = ctx

    // 名册顾客（初始普通/板板，绑定 KOOK ID 8001），并校验名册 KOOK ID 唯一
    const cust1 = await admin.post('/admin/customers/save', {
      kookName: '老板一号',
      kookId: '8001',
      kookTag: '玩神 ⋆ 板板',
      vipFloor: 0,
    })
    expect(cust1.kookId).toBe('8001')
    expect((await admin.request('/admin/customers/save', {
      method: 'POST',
      body: { kookName: '撞号顾客', kookId: '8001', vipFloor: 0 },
    })).code).toBe(409)

    // 第一单：开始服务后但尚未确认完成前，不授予 KOOK VIP 头衔、不发贺卡
    const flow1 = await completeAssistedOrder(ctx, { customerId: cust1.id, quantity: 1 })
    await new Promise((r) => setTimeout(r, 30))
    expect(kook.grants).toHaveLength(0)
    expect(kook.dms).toHaveLength(0)

    // 管理员确认完成：订单金额跨过 VIP3，直接从 普通(板板) 升入 VIP3(𝒗3)
    const targetLevel = 3
    const expectedRole = ROLES.V3
    await flow1.reportAndConfirm()

    await vi.waitFor(() => expect(kook.dms).toHaveLength(1))
    expect(kook.grants).toEqual([{ guild_id: GUILD_ID, user_id: '8001', role_id: expectedRole }])
    expect(kook.revokes).toEqual([{ guild_id: GUILD_ID, user_id: '8001', role_id: ROLES.BANBAN }])
    expect(kook.members.get('8001').roles).toEqual([expectedRole])
    const cardJson = JSON.parse(kook.dms[0].content)
    const cardText = JSON.stringify(cardJson)
    expect(kook.dms[0].target_id).toBe('8001')
    expect(cardText).toContain('老板一号')
    expect(cardText).toContain(`VIP${targetLevel}`)
    expect(cardText).toContain(`𝒗${targetLevel}`)

    // 完成后客服代登记售后，随后拒绝售后（状态从 refunding 回到 completed）：绝不重复授衔或重复发贺卡
    const afterDetail = await cs.client.get('/admin/orders/detail', { id: flow1.orderId })
    const refunding = await cs.client.post(
      '/admin/orders/aftersale',
      { orderId: flow1.orderId, reason: '核对账单', version: afterDetail.version },
      idem(),
    )
    await cs.client.post(
      '/admin/orders/review',
      { orderId: flow1.orderId, approve: false, reason: '核对无误无需退费', version: refunding.version },
      idem(),
    )
    await new Promise((r) => setTimeout(r, 40))
    expect(kook.grants).toHaveLength(1)
    expect(kook.dms).toHaveLength(1)

    // 已有 VIP4 保底的老老板下小单（消费额仅达 VIP3，低于保底 VIP4），不降级也不误发贺卡
    const floored = await admin.post('/admin/customers/save', {
      kookName: '保底四号',
      kookId: '8003',
      kookTag: '𝒗4',
      vipFloor: 4,
    })
    const flowFloored = await completeAssistedOrder(ctx, { customerId: floored.id, quantity: 1 })
    await flowFloored.reportAndConfirm()
    await new Promise((r) => setTimeout(r, 40))
    expect(kook.grants).toHaveLength(1)
    expect(kook.dms).toHaveLength(1)

    // 服务器里唯一同名的 8002 属于其他顾客。无 ID 的顾客等待管理员核对，绝不能借用别人的账号。
    await admin.post('/admin/customers/save', { kookName: '另一位顾客', kookId: '8002', vipFloor: 0 })
    const flowNew = await completeAssistedOrder(ctx, { kookName: '新客无ID', quantity: 1 })
    await flowNew.reportAndConfirm()
    await vi.waitFor(async () => {
      const rec = await admin.get('/admin/kook/role-sync/records', { status: 'failed' })
      expect(rec.items[0]?.lastError).toContain('补填 KOOK 用户 ID')
    })
    const roster = await admin.get('/admin/customers/list', { keyword: '新客无ID' })
    expect(roster.list[0].kookId).toBe('')
    expect(kook.calls.some(c => c.path === '/guild/user-list')).toBe(false)
    expect(kook.dms).toHaveLength(1)
    expect(kook.grants).toHaveLength(1)
    expect(kook.members.get('8002').roles).toEqual([])

    kook.members.set('8004', { id: '8004', nickname: '新昵称', roles: [] })
    await admin.post('/admin/customers/save', { ...roster.list[0], kookId: '8004' })
    await admin.post('/admin/kook/retry')
    await vi.waitFor(() => expect(kook.dms).toHaveLength(2))
    expect(kook.grants[1]).toEqual({ guild_id: GUILD_ID, user_id: '8004', role_id: expectedRole })
    expect(kook.dms[1].target_id).toBe('8004')
  }, 45000)

  const rateLimit = (kook, path = '/guild-role/grant') =>
    kook.injectOnce(path, () => kook.json({ code: 429 }, 429, { 'x-rate-limit-reset': '120' }))
  const task = kind => shop.db.sql.prepare('SELECT * FROM kook_role_tasks WHERE kind=? ORDER BY id DESC LIMIT 1').get(kind)
  async function changeKook(admin, kook) {
    await admin.post('/admin/settings', withSettingsBase({ kook }, await admin.get('/admin/settings')))
  }

  it('新 VIP 档未配置身份组时保留旧身份组，不发贺卡', async () => {
    const ctx = await bootShop()
    const { kook, admin } = ctx
    await changeKook(admin, { vipRoleIds: { 5: '' } })
    const c = await admin.post('/admin/customers/save', { kookName: '老板一号', kookId: '8001', vipFloor: 0 })
    const order = await completeAssistedOrder(ctx, { customerId: c.id })
    await order.reportAndConfirm()
    await vi.waitFor(() => expect(task('vip_upgrade')?.status).toBe('skipped'))
    expect(kook.members.get('8001').roles).toEqual([ROLES.BANBAN])
    expect(kook.grants).toHaveLength(0)
    expect(kook.revokes).toHaveLength(0)
    expect(kook.dms).toHaveLength(0)
  }, 30000)

  it.each(['换绑', '改映射', '退款', '关同步'])('顾客升 VIP 授予受限后%s，重试不执行旧任务', async change => {
    const ctx = await bootShop()
    const { kook, admin, cs } = ctx
    const c = await admin.post('/admin/customers/save', { kookName: '老板一号', kookId: '8001', vipFloor: 0 })
    const order = await completeAssistedOrder(ctx, { customerId: c.id })
    rateLimit(kook)
    await order.reportAndConfirm()
    await vi.waitFor(() => expect(task('vip_upgrade')?.attempts).toBe(1))
    if (change === '换绑') await admin.post('/admin/customers/save', { ...c, kookId: '8002' })
    if (change === '改映射') await changeKook(admin, { vipRoleIds: { 5: '999' } })
    if (change === '关同步') await changeKook(admin, { roleSyncEnabled: false })
    if (change === '退款') {
      const { orderId } = order
      await cs.client.post('/admin/orders/aftersale', { orderId, reason: '重复开单' }, idem())
      await cs.client.post('/admin/orders/review', { orderId, approve: true }, idem())
    }
    await admin.post('/admin/kook/retry')
    await vi.waitFor(() => expect(task('vip_upgrade')?.status).toBe('skipped'))
    expect(kook.grants).toHaveLength(0)
    expect(kook.revokes).toHaveLength(0)
    expect(kook.dms).toHaveLength(0)
  }, 30000)

  it.each(['停用', '换绑', '解绑'])('打手调级授予受限后%s，旧账号撤权且重试不再授予', async change => {
    const { kook, admin, booster } = await bootShop()
    rateLimit(kook)
    await admin.post('/admin/staff/booster', { id: booster.id, rank: '魔王' })
    await vi.waitFor(() => expect(task('booster_rank')?.attempts).toBe(1))
    if (change === '停用') {
      await admin.post('/admin/staff/status', { id: booster.id, status: 'disabled' })
    } else {
      kook.members.set('7003', { id: '7003', nickname: '新账号', roles: [] })
      await admin.post('/admin/staff/kook', { id: booster.id, kookId: change === '换绑' ? '7003' : '' })
    }
    await vi.waitFor(() => expect(task('staff_disable')?.status).toBe('sent'))
    await admin.post('/admin/kook/retry')
    await vi.waitFor(() => expect(task('booster_rank')?.status).toBe('skipped'))
    expect(kook.members.get('7001').roles).toEqual([ROLES.V3])
    expect(kook.channelUsers[CS_CH].has('7001')).toBe(false)
    expect(kook.channelUsers[BOOSTER_CH].has('7001')).toBe(false)
    expect(kook.grants).toEqual(change === '换绑' ? [{ user_id: '7003', guild_id: GUILD_ID, role_id: ROLES.DEMON }] : [])
    expect(kook.dms).toHaveLength(0)
  }, 30000)

  it('停用后重新启用，不重放过期撤权任务', async () => {
    const { kook, admin, booster } = await bootShop()
    rateLimit(kook, '/channel-role/delete')
    await admin.post('/admin/staff/status', { id: booster.id, status: 'disabled' })
    await vi.waitFor(() => expect(task('staff_disable')?.attempts).toBe(1))
    await admin.post('/admin/staff/status', { id: booster.id, status: 'active' })
    await admin.post('/admin/kook/retry')
    await vi.waitFor(() => expect(task('staff_disable')?.status).toBe('skipped'))
    expect(kook.channelDeletes).toHaveLength(0)
    expect(kook.revokes).toHaveLength(0)
  }, 30000)

  it('撤权读取成员失败时先移除已知权限，重试后继续清理附加员工组', async () => {
    const { kook, admin, booster } = await bootShop()
    kook.injectOnce('/user/view', () => kook.json({ code: 500, message: '暂时不可用' }, 500))
    await admin.post('/admin/staff/kook', { id: booster.id, kookId: '' })
    await vi.waitFor(() => expect(task('staff_disable')?.attempts).toBe(1))
    expect(task('staff_disable').status).toBe('queued')
    expect(kook.members.get('7001').roles).toEqual([ROLES.BOOSTER_BASE, ROLES.V3])
    await admin.post('/admin/kook/retry')
    await vi.waitFor(() => expect(task('staff_disable')?.status).toBe('sent'))
    expect(kook.members.get('7001').roles).toEqual([ROLES.V3])
    expect(kook.channelDeletes).toHaveLength(2)
    expect(kook.revokes).toHaveLength(2)
  }, 30000)

  it('停用后以原等级重新启用，不再补发之前的晋升贺卡', async () => {
    const { kook, admin, booster } = await bootShop()
    rateLimit(kook, '/direct-message/create')
    await admin.post('/admin/staff/booster', { id: booster.id, rank: '魔王' })
    await vi.waitFor(() => expect(task('booster_rank')?.attempts).toBe(1))
    await admin.post('/admin/staff/status', { id: booster.id, status: 'disabled' })
    await vi.waitFor(() => expect(task('staff_disable')?.status).toBe('sent'))
    await admin.post('/admin/staff/status', { id: booster.id, status: 'active' })
    await vi.waitFor(() => expect(task('staff_role')?.status).toBe('sent'))
    await admin.post('/admin/kook/retry')
    await vi.waitFor(() => expect(task('booster_rank')?.status).toBe('skipped'))
    expect(kook.members.get('7001').roles).toContain(ROLES.DEMON)
    expect(kook.dms).toHaveLength(0)
  }, 30000)

  it('渲染贺卡等待 KOOK 返回期间关闭贺卡，发信前再次核对开关', async () => {
    const { kook, admin, booster } = await bootShop()
    kook.injectOnce('/guild/view', () => {
      const settings = shop.db.load('settings')
      settings.kook.boosterCardEnabled = false
      shop.db.save('settings', settings)
    })
    await admin.post('/admin/staff/booster', { id: booster.id, rank: '魔王' })
    await vi.waitFor(() => expect(task('booster_rank')?.status).toBe('sent'))
    expect(kook.grants).toHaveLength(1)
    expect(kook.dms).toHaveLength(0)
  }, 30000)

  it('打手等级在后台调升时同步身份组并发升级贺卡；降级或清空只改身份组不发贺卡；打手自助改资料不越权触发', async () => {
    const { kook, admin, cs, booster } = await bootShop()
    kook.grants.length = 0
    kook.revokes.length = 0
    kook.dms.length = 0

    // 1) 打手本人调 /admin/me/profile 改等级：绝不触发 KOOK 角色授予或贺卡
    await booster.client.post('/admin/me/profile', { rank: '明星' })
    await new Promise((r) => setTimeout(r, 30))
    expect(kook.grants).toHaveLength(0)
    expect(kook.dms).toHaveLength(0)
    // 管理员先调回 PRO（降级：明星 -> PRO，不发贺卡）
    await admin.post('/admin/staff/booster', { id: booster.id, rank: 'PRO' })
    await vi.waitFor(() => expect(kook.grants).toHaveLength(1))
    expect(kook.grants[0]).toEqual({ guild_id: GUILD_ID, user_id: '7001', role_id: ROLES.PRO })
    expect(kook.revokes).toContainEqual({ guild_id: GUILD_ID, user_id: '7001', role_id: ROLES.STAR })
    expect(kook.dms).toHaveLength(0)

    kook.grants.length = 0
    kook.revokes.length = 0

    // 2) 客服在后台将打手从 PRO 晋升为 魔王：授予魔王组、移除 PRO 组，并私信发晋升贺卡
    await cs.client.post('/admin/staff/booster', { id: booster.id, rank: '魔王' })
    await vi.waitFor(() => expect(kook.dms).toHaveLength(1))
    expect(kook.grants).toEqual([{ guild_id: GUILD_ID, user_id: '7001', role_id: ROLES.DEMON }])
    expect(kook.revokes).toEqual([{ guild_id: GUILD_ID, user_id: '7001', role_id: ROLES.PRO }])
    expect(kook.dms[0].target_id).toBe('7001')
    const promoText = kook.dms[0].content
    expect(promoText).toContain('阿风')
    expect(promoText).toContain('PRO')
    expect(promoText).toContain('魔王')
    expect(promoText).toContain('玩神 ⋆ 魔王')

    // 3) 管理员在后台将打手从 魔王 降级为 技术S：授予技术S、移除魔王，但不发贺卡
    await admin.post('/admin/staff/booster', { id: booster.id, rank: '技术S' })
    await vi.waitFor(() => expect(kook.grants).toHaveLength(2))
    expect(kook.grants[1]).toEqual({ guild_id: GUILD_ID, user_id: '7001', role_id: ROLES.TECH_S })
    expect(kook.revokes[1]).toEqual({ guild_id: GUILD_ID, user_id: '7001', role_id: ROLES.DEMON })
    expect(kook.dms).toHaveLength(1)
  }, 30000)

  it('后台停用打手或客服时瞬间移除派单频道个人权限与全部员工身份组，同时保留其顾客 VIP 头衔', async () => {
    const { kook, admin, cs, booster } = await bootShop()
    kook.grants.length = 0
    kook.revokes.length = 0
    kook.channelDeletes.length = 0

    // 7001 当前持有：[PRO, 打手组, 𝒗3]，并且在客服频道和打手频道有个人权限
    expect(kook.members.get('7001').roles).toEqual([ROLES.PRO, ROLES.BOOSTER_BASE, ROLES.V3])
    await admin.post('/admin/staff/status', { id: booster.id, status: 'disabled' })

    await vi.waitFor(() => expect(kook.revokes.length).toBeGreaterThanOrEqual(2))
    expect(kook.channelDeletes).toEqual([
      { channel_id: CS_CH, type: 'user_id', value: '7001' },
      { channel_id: BOOSTER_CH, type: 'user_id', value: '7001' },
    ])
    expect(kook.channelUsers[CS_CH].has('7001')).toBe(false)
    expect(kook.channelUsers[BOOSTER_CH].has('7001')).toBe(false)
    // PRO 与 打手组 均被移除，但作为顾客的 𝒗3 头衔完好保留！
    expect(kook.members.get('7001').roles).toEqual([ROLES.V3])

    // 停用客服 7002（持有 玩神 ⋆ 客服 + 售后专员）：两个员工身份组与两个派单频道个人权限全部移除
    kook.revokes.length = 0
    kook.channelDeletes.length = 0
    await admin.post('/admin/staff/status', { id: cs.id, status: 'disabled' })
    await vi.waitFor(() => expect(kook.revokes.length).toBeGreaterThanOrEqual(2))
    expect(kook.channelDeletes).toEqual([
      { channel_id: CS_CH, type: 'user_id', value: '7002' },
      { channel_id: BOOSTER_CH, type: 'user_id', value: '7002' },
    ])
    expect(kook.members.get('7002').roles).toEqual([])
  }, 30000)

  it('容错与记录：私信拒收记为 blocked 且不暂停机器人；429 断点重试不重复发操作；403 顺位不足失败后可一键重试；测试贺卡与日志正常', async () => {
    const { kook, admin, booster } = await bootShop()
    // 先将打手设为 技术S（降级不发卡），便于后续连续测试三次晋升：技术S -> 顶级 -> PRO -> 魔王
    await admin.post('/admin/staff/booster', { id: booster.id, rank: '技术S' })
    await vi.waitFor(() => expect(kook.members.get('7001').roles).toContain(ROLES.TECH_S))
    kook.grants.length = 0
    kook.revokes.length = 0
    kook.dms.length = 0

    // 1) 模拟 429 限流发生在 direct-message/create（技术S -> 顶级）：角色不会重复 grant/revoke，5s 轮询重试后贺卡只发 1 次
    kook.injectOnce('/direct-message/create', () => kook.json({ code: 429, message: 'rate limit' }, 429, { 'x-rate-limit-reset': '1' }))
    await admin.post('/admin/staff/booster', { id: booster.id, rank: '顶级' })
    await vi.waitFor(() => expect(kook.dms).toHaveLength(1), { timeout: 9000 })
    expect(kook.grants.filter((g) => g.role_id === ROLES.TOP)).toHaveLength(1)
    expect(kook.revokes.filter((g) => g.role_id === ROLES.TECH_S)).toHaveLength(1)

    // 2) 模拟对方拒收机器人私信 40300（顶级 -> PRO）：角色照常更新，状态记为 blocked，派单机器人不暂停
    kook.injectOnce('/direct-message/create', () => kook.json({ code: 40300, message: '对方拒收私信' }, 403))
    await admin.post('/admin/staff/booster', { id: booster.id, rank: 'PRO' })
    await vi.waitFor(async () => {
      const st = await admin.get('/admin/kook/status')
      expect(st.roleSync.blocked).toBe(1)
      expect(st.paused).toBe('')
    })
    expect(kook.members.get('7001').roles).toContain(ROLES.PRO)

    // 3) 模拟机器人角色顺位低于 魔王（guild-role/grant 返回 40300）：立即记 failed 并给出顺位提示，修复后点 retry 补跑成功
    kook.injectOnce('/guild-role/grant', () => kook.json({ code: 40300, message: 'missing permission' }, 403))
    await admin.post('/admin/staff/booster', { id: booster.id, rank: '魔王' })
    await vi.waitFor(async () => {
      const st = await admin.get('/admin/kook/status')
      expect(st.roleSync.failed).toBe(1)
      expect(st.roleSync.lastError).toContain('顺位')
      expect(st.paused).toBe('')
    })

    const retried = await admin.post('/admin/kook/retry')
    expect(retried.count).toBe(1)
    await vi.waitFor(async () => {
      const st = await admin.get('/admin/kook/status')
      expect(st.roleSync.failed).toBe(0)
      expect(st.roleSync.sent).toBeGreaterThanOrEqual(2)
    })
    expect(kook.members.get('7001').roles).toContain(ROLES.DEMON)

    // 4) 查询同步记录与筛选 + 测试发送升级贺卡（默认发给管理员绑定的 6001）+ 审计文案校验
    const allRecs = await admin.get('/admin/kook/role-sync/records')
    expect(allRecs.total).toBeGreaterThanOrEqual(3)
    const blockedRecs = await admin.get('/admin/kook/role-sync/records', { status: 'blocked', kind: 'booster_rank' })
    expect(blockedRecs.total).toBe(1)
    expect(blockedRecs.items[0].nickname).toBe('打手阿风')

    const dmsBeforeTest = kook.dms.length
    await admin.post('/admin/kook/role-sync/test', { kind: 'vip' })
    await vi.waitFor(() => expect(kook.dms.length).toBe(dmsBeforeTest + 1))
    expect(kook.dms.at(-1).target_id).toBe('6001')
    expect(kook.dms.at(-1).content).toContain('示例老板')

    await admin.post('/admin/kook/role-sync/test', { kind: 'booster', userId: '8001' })
    await vi.waitFor(() => expect(kook.dms.length).toBe(dmsBeforeTest + 2))
    expect(kook.dms.at(-1).target_id).toBe('8001')
    expect(kook.dms.at(-1).content).toContain('示例打手')

    expect(labelOf('POST /admin/kook/role-sync/test')).toBe('发送 KOOK 升级贺卡测试')
    const audit = await admin.get('/admin/audit', { category: 'operation' })
    expect(audit.list.some((it) => it.label === '发送 KOOK 升级贺卡测试')).toBe(true)
  }, 45000)

  it('v8 数据库启动时自动升级到最新版本并创建 kook_role_tasks 表', async () => {
    const temp = realpathSync(tmpdir())
    const root = mkdtempSync(join(temp, 'h5-shop-v8-upgrade-'))
    try {
      mkdirSync(join(root, 'uploads'), { mode: 0o700 })
      const { migratePeople } = await import('../server/people-v4.mjs')
      const sql = new DatabaseSync(join(root, 'shop.sqlite'))
      try {
        sql.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'))
        sql.prepare('INSERT INTO settings VALUES(1,?)').run(JSON.stringify(DEFAULT_SETTINGS))
        sql.exec(readFileSync(new URL('../server/audit-v2.sql', import.meta.url), 'utf8'))
        sql.exec(readFileSync(new URL('../server/kook-v3.sql', import.meta.url), 'utf8'))
        migratePeople(sql)
        sql.exec(readFileSync(new URL('../server/roster-v5.sql', import.meta.url), 'utf8'))
        sql.exec(readFileSync(new URL('../server/roster-v6.sql', import.meta.url), 'utf8'))
        sql.exec(readFileSync(new URL('../server/order-v7.sql', import.meta.url), 'utf8'))
        sql.exec(readFileSync(new URL('../server/kook-welcome-v8.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=8')
      } finally {
        sql.close()
      }

      const server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
      try {
        expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(9)
        expect(server.db.sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
        const table = server.db.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kook_role_tasks'").get()
        expect(table?.name).toBe('kook_role_tasks')
      } finally {
        await server.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})
