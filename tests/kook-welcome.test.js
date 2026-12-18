import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '../server/database.mjs'
import { startServer } from '../server/index.mjs'
import { welcomeCard, welcomeChannelCard } from '../server/kook-cards.mjs'
import { extractKookEmojis, parseKookMarkdown, serializeKookDom } from '../src/admin/utils/kookMarkdown.js'
import { DEFAULT_SETTINGS, DEFAULT_WELCOME_CHANNEL_LINES, DEFAULT_WELCOME_CONTENT, DEFAULT_WELCOME_IMAGE, kookSettings } from '../src/mock/seed.js'
import { localShop } from './local-helpers.js'

const GUILD_ID = '3076809726117191'
const BOT_ID = '99990001'
const WELCOME_CHANNEL = '8785381163703061'
const credentials = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))
async function until(check, what = '条件') {
  for (let i = 0; i < 200; i++) {
    const value = await check()
    if (value) return value
    await wait(10)
  }
  throw new Error('等待超时：' + what)
}

function fakeKook({ selfId = BOT_ID, bots = new Set() } = {}) {
  const calls = []
  const sockets = []
  const dmFailures = []
  const assetFailures = []
  const emojiFailures = []
  const messageFailures = []
  const hiddenUsers = new Set()
  let userViews = 0
  const json = (body, init) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' }, ...init })

  async function fetch(url, init = {}) {
    const parsed = new URL(url)
    const path = parsed.pathname.replace('/api/v3', '')
    if (path === '/gateway/index') return json({ code: 0, data: { url: 'wss://gateway.test/ws' } })
    if (path === '/user/me') return json({ code: 0, data: { id: selfId, username: '小玩', bot: true } })
    if (path === '/user/view') {
      const uid = parsed.searchParams.get('user_id')
      userViews += 1
      if (hiddenUsers.has(uid)) return json({ code: 40000, message: '用户不存在' }, { status: 400 })
      return json({ code: 0, data: { id: uid, bot: bots.has(uid), nickname: '新人' + uid, username: 'u' + uid, identify_num: '0' + uid.slice(-3) } })
    }
    if (path === '/guild-emoji/list') {
      const fail = emojiFailures.shift()
      if (fail) return fail(json)
      return json({
        code: 0,
        data: {
          items: [
            { id: `${GUILD_ID}/3MQegCBtau00k00k`, name: '8d196200' },
            { id: `${GUILD_ID}/zeN9u48EX600k00k`, name: '02d6f3ea' },
          ],
        },
      })
    }
    if (path === '/asset/create') {
      const file = init.body.get('file')
      calls.push({ path, fileName: file?.name, fileType: file?.type, fileSize: file?.size, auth: init.headers.Authorization })
      const fail = assetFailures.shift()
      if (fail) return fail(json)
      return json({ code: 0, data: { url: 'https://img.kookapp.cn/assets/test-upload.png' } })
    }
    const body = JSON.parse(init.body)
    calls.push({ path, body, auth: init.headers.Authorization })
    if (path === '/direct-message/create') {
      const fail = dmFailures.shift()
      if (fail) return fail(json)
    }
    if (path === '/message/create') {
      const fail = messageFailures.shift()
      if (fail) return fail(json)
    }
    if (path === '/message/create' || path === '/direct-message/create') {
      return json({ code: 0, data: { msg_id: 'm-' + calls.length } })
    }
    return json({ code: 0, data: {} })
  }

  class WebSocket {
    constructor(url) {
      this.url = url
      this.sent = []
      sockets.push(this)
    }
    send(data) { this.sent.push(JSON.parse(data)) }
    close() { this.closed = true; this.onclose?.() }
    emit(msg) { this.onmessage?.({ data: JSON.stringify(msg) }) }
  }

  return { calls, sockets, dmFailures, assetFailures, emojiFailures, messageFailures, hiddenUsers, userViews: () => userViews, fetch, WebSocket }
}

let shop
afterEach(async () => {
  await shop?.close()
  shop = null
})

async function setup({ welcomeEnabled = true, welcomeGuildId = GUILD_ID, welcomeChannelId = '', guildId = '', selfId = BOT_ID, bots = new Set(), now, welcomePaceMs = 0, log } = {}) {
  const kook = fakeKook({ selfId, bots })
  const clock = now || Date.now
  shop = await localShop({
    kook: { env: { SHOP_KOOK_TOKEN: 'test-token-0123456789' }, fetch: kook.fetch, WebSocket: kook.WebSocket, now: clock, welcomePaceMs, ...(log && { log }) },
  })
  const admin = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '管理员' })
  const me = await admin.get('/admin/me')
  await admin.post('/admin/staff/kook', { id: me.id, kookId: '3001' })

  const cs = shop.client()
  const csPass = randomUUID()
  await admin.post('/admin/staff/save', { username: 'support', name: '客服', role: 'cs', password: csPass, games: [] })
  await cs.post('/admin/login', { username: 'support', password: csPass })
  await cs.post('/admin/me/password', { oldPassword: csPass, newPassword: randomUUID() })

  await admin.post('/admin/settings', {
    kook: {
      enabled: false,
      csChannelId: '',
      boosterChannelId: '',
      guildId,
      welcomeEnabled,
      welcomeGuildId,
      ...(welcomeChannelId && { welcomeChannelEnabled: true, welcomeChannelId }),
    },
  })

  const socket = async () => {
    const ws = await until(() => kook.sockets.at(-1), '网关连接')
    if (!ws.online) {
      ws.emit({ s: 1, d: { code: 0, session_id: 's-welcome' } })
      ws.online = true
    }
    return ws
  }

  let seq = 0
  async function join(userId, { guild = GUILD_ID, eventId = 'join-' + ++seq, joinedAt = clock() } = {}) {
    const ws = await socket()
    ws.emit({
      s: 0,
      sn: seq,
      d: {
        channel_type: 'GROUP',
        type: 255,
        target_id: guild,
        author_id: '1',
        content: '',
        msg_id: eventId,
        extra: { type: 'joined_guild', body: { user_id: userId, joined_at: joinedAt } },
      },
    })
  }

  const dms = () => kook.calls.filter((c) => c.path === '/direct-message/create')
  const posts = () => kook.calls.filter((c) => c.path === '/message/create')
  const rows = () => shop.db.sql.prepare('SELECT * FROM kook_welcomes ORDER BY created_at, user_id').all()

  return { kook, admin, cs, me, socket, join, dms, posts, rows }
}

describe('KOOK 新人进服欢迎私信', () => {
  it('默认欢迎卡片结构符合 KOOK CardMessage 规范并保留参考文案与配图', () => {
    const raw = welcomeCard({ content: DEFAULT_WELCOME_CONTENT, image: DEFAULT_WELCOME_IMAGE })
    const cards = JSON.parse(raw)
    expect(cards).toHaveLength(1)
    expect(cards[0]).toMatchObject({ type: 'card', theme: 'invisible', size: 'lg' })
    expect(cards[0].modules[0]).toMatchObject({ type: 'section', text: { type: 'kmarkdown', content: DEFAULT_WELCOME_CONTENT } })
    expect(cards[0].modules[1]).toMatchObject({ type: 'container', elements: [{ type: 'image', src: DEFAULT_WELCOME_IMAGE, size: 'lg' }] })
    expect(raw).toContain('KOOK 260217 玩神电竞陪玩店')
    expect(raw).toContain('https://kook.vip/dp991X')
    expect(raw).toContain('https://kook.vip/9Myt6z')
  })

  it('预览解析器正确还原 KOOK 表情、加粗、链接与空行，且不解析原始 HTML', () => {
    const lines = parseKookMarkdown(DEFAULT_WELCOME_CONTENT)
    expect(lines.some((l) => l.blank)).toBe(true)
    const tokens = lines.flatMap((l) => l.tokens)
    expect(tokens.filter((t) => t.type === 'emoji')).toHaveLength(10)
    expect(tokens.find((t) => t.type === 'emoji').src).toBe('https://img.kookapp.cn/emojis/3076809726117191/3MQegCBtau00k00k.png')
    expect(tokens.filter((t) => t.type === 'bold').map((t) => t.text)).toContain('KOOK 260217 玩神电竞陪玩店')
    expect(tokens.filter((t) => t.type === 'link').map((t) => [t.label, t.href])).toEqual([
      ['24h客服接待', 'https://kook.vip/dp991X'],
      ['游戏价目表', 'https://kook.vip/9Myt6z'],
    ])

    const xss = parseKookMarkdown('<script>alert(1)</script> (met)all(met)')
    expect(xss[0].tokens.find((t) => t.type === 'text').text).toContain('<script>alert(1)</script>')
    expect(xss[0].tokens.find((t) => t.type === 'mention').text).toBe('@全体成员')
  })

  it('开启后新用户进服发送一次私信，即使订单通知关闭也能工作；重放、退服重进与重启均不重复发', async () => {
    const t = await setup()
    await t.join('5001', { eventId: 'evt-same' })
    await until(() => t.dms().length === 1 && t.rows()[0]?.status === 'sent', '首次发送完成')

    expect(t.dms()[0].body).toMatchObject({ type: 10, target_id: '5001' })
    expect(t.dms()[0].body.content).toContain('玩神电竞陪玩店')
    expect((await t.admin.get('/admin/kook/status')).welcome).toMatchObject({ enabled: true, sent: 1, blocked: 0, failed: 0 })

    // 同一事件重放、退服重进（新事件 ID）、并发事件，均不再重复发
    await t.join('5001', { eventId: 'evt-same' })
    await t.join('5001', { eventId: 'evt-rejoin' })
    await Promise.all([t.join('5002', { eventId: 'evt-c1' }), t.join('5002', { eventId: 'evt-c2' })])
    await until(() => t.rows().filter((r) => r.status === 'sent').length === 2, '5002 发送完成')
    expect(t.dms().map((d) => d.body.target_id)).toEqual(['5001', '5002'])

    // 重启服务后，原已发过的 5001 再进服也不重复发送
    await shop.restart()
    await t.socket()
    await t.join('5001', { eventId: 'evt-after-restart' })
    await wait(50)
    expect(t.dms().filter((d) => d.body.target_id === '5001')).toHaveLength(1)
  })

  it('未开启、非目标服务器、过期重放、机器人账号与自身均不会发送私信', async () => {
    let clock = Date.now()
    const warnings = []
    const log = { info() {}, warn: (...args) => warnings.push(args.join(' ')), error: () => {} }
    const t = await setup({ welcomeEnabled: false, bots: new Set(['6002']), now: () => clock, log })
    await t.join('6001')
    await wait(50)
    expect(t.dms()).toHaveLength(0)
    expect(t.rows()).toHaveLength(0) // 未开启时不写去重记录，之后开启仍可欢迎

    // 必须显式配置 welcomeGuildId，即使配置了成员同步 guildId 也不会自动沿用
    await t.admin.post('/admin/settings', { kook: { welcomeEnabled: true, welcomeGuildId: GUILD_ID, guildId: GUILD_ID } })
    await t.join('6001', { guild: '888888' }) // 其他服务器忽略
    await t.join('6001', { joinedAt: clock - 11 * 60e3 }) // 超过 10 分钟的过期事件忽略并打日志
    await wait(50)
    expect(t.dms()).toHaveLength(0)
    expect(t.rows()).toHaveLength(0)
    expect(warnings.some((w) => w.includes('过期') && w.includes('时钟同步'))).toBe(true)

    // 机器人自己或服务器内其他机器人不发私信，但会记为 skipped
    await t.join(BOT_ID)
    await t.join('6002')
    await until(() => t.rows().length === 2 && t.rows().every((r) => r.status === 'skipped'), '机器人跳过记录')
    expect(t.dms()).toHaveLength(0)

    // 正常真人用户 6001 现在进服可以收到
    await t.join('6001')
    await until(() => t.dms().length === 1, '真人收到欢迎')
    expect(t.dms()[0].body.target_id).toBe('6001')
  })

  it('私信被拒收记为 blocked、内容错误(400)记为 failed 且均含错误码，不暂停订单；429 自动重试', async () => {
    const t = await setup()
    await t.admin.post('/admin/settings', { kook: { enabled: true, csChannelId: '9001', boosterChannelId: '9002' } })

    // 1) 403 / 40300 拒收私信 -> blocked，且不影响后续订单卡片发送
    t.kook.dmFailures.push((json) => json({ code: 40300, message: '对方关闭了私信' }, { status: 403 }))
    await t.join('7001')
    await until(() => t.rows().find((r) => r.user_id === '7001')?.status === 'blocked', '记录 blocked')
    expect(t.rows().find((r) => r.user_id === '7001').last_error).toContain('code 40300')
    const st = await t.admin.get('/admin/kook/status')
    expect(st.paused).toBe('')
    expect(st.welcome).toMatchObject({ pending: 0, blocked: 1, sent: 0 })

    // 订单依然正常发到 KOOK 频道
    const buyer = shop.client()
    await buyer.post('/auth/register', credentials('buyer_w'))
    const detail = await buyer.get('/goods/detail', { id: 'top-02' })
    const offer = detail.options.find((o) => o.id === 'p11')
    await buyer.post('/orders/create', {
      goodsId: detail.id, optionId: offer.id, quantity: 1, expectedAmount: offer.price,
      form: ['PC 国服'], preferredBoosterIds: [], remark: '', contactType: 'qq', contact: '12345', gameId: 'G1', teamCode: 'T1',
    })
    await until(() => t.kook.calls.some((c) => c.path === '/message/create' && c.body.target_id === '9001'), '订单卡片不受影响')

    // 2) 400 / 40000 卡片内容或图片链接错误 -> failed（不混进 blocked），记录错误码
    t.kook.dmFailures.push((json) => json({ code: 40000, message: '卡片格式无效' }, { status: 400 }))
    await t.join('7004')
    await until(() => t.rows().find((r) => r.user_id === '7004')?.status === 'failed', '记录 400 failed')
    expect(t.rows().find((r) => r.user_id === '7004').last_error).toContain('code 40000')

    // 3) 429 限流后按 header 退避重试并成功
    t.kook.dmFailures.push((json) => json({ code: 429, message: 'rate limit' }, { status: 429, headers: { 'X-Rate-Limit-Reset': '0.1' } }))
    await t.join('7002')
    await until(() => t.rows().find((r) => r.user_id === '7002')?.status === 'sent', '429 重试后发送成功')
    expect(t.rows().find((r) => r.user_id === '7002').attempts).toBe(2)

    // 4) 500 服务端错误 -> failed，最多尝试一次
    t.kook.dmFailures.push((json) => json({ code: 500, message: 'internal' }, { status: 500 }))
    await t.join('7003')
    await until(() => t.rows().find((r) => r.user_id === '7003')?.status === 'failed', '记录 failed')
    expect(t.rows().find((r) => r.user_id === '7003').attempts).toBe(1)
  })

  it('启动时将遗留 pending 记录收尾为 failed，不自动重发；高并发进服按队列节奏限速发送', async () => {
    const t = await setup({ welcomePaceMs: 60 })
    // 模拟上次停机/崩溃遗留在数据库里的 pending 记录
    shop.db.sql.prepare("INSERT INTO kook_welcomes(guild_id,user_id,event_id,status,created_at) VALUES(?,?,?,'pending',?)")
      .run(GUILD_ID, '8001', 'evt-stuck', Date.now() - 5000)

    await shop.restart()
    await t.socket()

    const stuck = t.rows().find((r) => r.user_id === '8001')
    expect(stuck.status).toBe('failed')
    expect(stuck.last_error).toBe('重启中断，不确定是否送达')
    expect((await t.admin.get('/admin/kook/status')).welcome).toMatchObject({ pending: 0, failed: 1, sent: 0 })

    // 该用户再次进服也不会重发
    await t.join('8001', { eventId: 'evt-retry-after-stuck' })
    await wait(50)
    expect(t.dms()).toHaveLength(0)

    // 同一时间进来多名新人，队列按间隔逐条发送
    const started = Date.now()
    await Promise.all([t.join('8002'), t.join('8003')])
    await until(() => t.dms().length === 2, '两条限速私信发送完成')
    expect(Date.now() - started).toBeGreaterThanOrEqual(45)
  })

  it('管理员可查看欢迎私信记录：按进服时间倒序、按状态筛选、分页，并用机器人显示昵称（查不到的留空）', async () => {
    const t = await setup()
    // 客服不能看
    expect((await t.cs.request('/admin/kook/welcome/records')).code).toBe(403)
    expect((await t.admin.get('/admin/kook/welcome/records'))).toMatchObject({ total: 0, items: [], counts: { all: 0 } })

    const insert = shop.db.sql.prepare('INSERT INTO kook_welcomes(guild_id,user_id,event_id,status,attempts,created_at,sent_at,last_error) VALUES(?,?,?,?,?,?,?,?)')
    const base = Date.now() - 3600e3
    insert.run(GUILD_ID, '3101', 'e1', 'sent', 1, base + 1000, base + 2000, null)
    insert.run(GUILD_ID, '3102', 'e2', 'blocked', 1, base + 3000, null, '令牌无效或机器人没有权限：对方已关闭私信 (code 40300)')
    insert.run(GUILD_ID, '3103', 'e3', 'sent', 3, base + 5000, base + 9000, null)
    insert.run(GUILD_ID, '3104', 'e4', 'skipped', 0, base + 7000, null, '跳过机器人账号')
    for (let i = 0; i < 21; i++) insert.run(GUILD_ID, String(4000 + i), 'f' + i, 'sent', 1, base - (i + 1) * 1000, base, null)
    t.kook.hiddenUsers.add('3103')

    const all = await t.admin.get('/admin/kook/welcome/records')
    expect(all).toMatchObject({ total: 25, page: 1, pageSize: 20, counts: { all: 25, sent: 23, blocked: 1, skipped: 1, failed: 0, pending: 0 } })
    expect(all.items).toHaveLength(20)
    expect(all.items.slice(0, 4).map((r) => r.userId)).toEqual(['3104', '3103', '3102', '3101'])
    expect(all.items[3]).toMatchObject({ status: 'sent', nickname: '新人3101', username: 'u3101', identifyNum: '0101', sentAt: base + 2000, lastError: '' })
    expect(all.items[1]).toMatchObject({ userId: '3103', attempts: 3, nickname: '' })
    expect(all.items[2]).toMatchObject({ status: 'blocked', lastError: expect.stringContaining('40300') })

    const page2 = await t.admin.get('/admin/kook/welcome/records', { page: 2 })
    expect(page2.items.map((r) => r.userId)).toEqual(['4016', '4017', '4018', '4019', '4020'])

    const blocked = await t.admin.get('/admin/kook/welcome/records', { status: 'blocked' })
    expect(blocked).toMatchObject({ total: 1, items: [{ userId: '3102' }] })
    expect((await t.admin.request('/admin/kook/welcome/records?status=nope')).code).toBe(400)

    // 昵称缓存：再看同一页不重复向 KOOK 查已查到的人
    const views = t.kook.userViews()
    await t.admin.get('/admin/kook/welcome/records', { status: 'blocked' })
    expect(t.kook.userViews()).toBe(views)
    // 只读：查看记录不会改动任何一条
    expect(t.rows()).toHaveLength(25)
  })

  it('测试欢迎私信接口不写去重表且仅管理员可调用，设置校验要求明确填写欢迎服务器和 https 配图', async () => {
    const t = await setup()
    // 客服无权调用
    expect((await t.cs.request('/admin/kook/welcome/test', { method: 'POST', body: {} })).code).toBe(403)

    // 管理员默认发给绑定 KOOK（3001），不写入 kook_welcomes，可重复测试
    await t.admin.post('/admin/kook/welcome/test', {})
    await until(() => t.dms().length === 1, '测试私信发出')
    expect(t.dms()[0].body.target_id).toBe('3001')
    await t.admin.post('/admin/kook/welcome/test', { userId: '3002' })
    await until(() => t.dms().length === 2, '指定用户测试私信发出')
    expect(t.dms()[1].body.target_id).toBe('3002')
    expect(t.rows()).toHaveLength(0)

    // 真实进服依然能正常发送给 3001
    await t.join('3001')
    await until(() => t.rows().length === 1 && t.rows()[0].status === 'sent', '真实进服未受测试影响')

    // 参数校验：即使填写了 guildId，开启 welcomeEnabled 时也必须明确填写 welcomeGuildId
    expect((await t.admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { welcomeEnabled: true, welcomeGuildId: '', guildId: GUILD_ID } },
    })).message).toMatch(/明确填写欢迎服务器 ID/)
    expect((await t.admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { welcomeImage: 'http://insecure.example/a.png' } },
    })).message).toMatch(/https:\/\//)
  })

  it('管理员可上传本地图片到 KOOK 图床，校验图片格式与权限，并正确透传上传失败', async () => {
    const t = await setup()
    const validPng = 'data:image/png;base64,' + Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(16, 1)]).toString('base64')
    const fakePng = 'data:image/png;base64,' + Buffer.alloc(24, 2).toString('base64')

    expect((await t.cs.request('/admin/kook/asset', { method: 'POST', body: { dataUrl: validPng } })).code).toBe(403)
    expect((await t.admin.request('/admin/kook/asset', { method: 'POST', body: { dataUrl: fakePng } })).code).toBe(400)
    expect((await t.admin.request('/admin/kook/asset', { method: 'POST', body: { dataUrl: 'data:text/plain;base64,aGVsbG8=' } })).code).toBe(400)

    const uploaded = await t.admin.post('/admin/kook/asset', { dataUrl: validPng })
    expect(uploaded).toEqual({ url: 'https://img.kookapp.cn/assets/test-upload.png' })
    const call = t.kook.calls.find((c) => c.path === '/asset/create')
    expect(call).toMatchObject({ fileName: 'welcome.png', fileType: 'image/png', fileSize: 24 })

    t.kook.assetFailures.push((json) => json({ code: 50000, message: '上传超时' }, { status: 500 }))
    const failed = await t.admin.request('/admin/kook/asset', { method: 'POST', body: { dataUrl: validPng } })
    expect(failed.code).toBe(502)
    expect(failed.message).toContain('code 50000')
  })

  it('可提取模板表情、将可视化 DOM 还原为 KMarkdown，并按权限拉取服务器表情列表', async () => {
    const emojis = extractKookEmojis(DEFAULT_WELCOME_CONTENT)
    expect(emojis).toHaveLength(5)
    expect(emojis[0]).toMatchObject({
      id: '3076809726117191/3MQegCBtau00k00k',
      name: '8d196200',
      code: '(emj)8d196200(emj)[3076809726117191/3MQegCBtau00k00k]',
      src: 'https://img.kookapp.cn/emojis/3076809726117191/3MQegCBtau00k00k.png',
    })

    // 模拟 contenteditable DOM 节点树，验证 serializeKookDom 能正确还原
    const txt = (v) => ({ nodeType: 3, nodeValue: v })
    const el = (tag, childNodes = [], dataset = {}, textContent = '') => ({
      nodeType: 1, tagName: tag, childNodes, dataset, textContent,
    })
    const dom = el('DIV', [
      el('DIV', [
        el('IMG', [], { kookEmj: emojis[0].code }),
        txt('\u00a0\u00a0'),
        el('STRONG', [txt('玩神电竞')]),
      ]),
      el('DIV', [el('BR')]),
      el('DIV', [el('SPAN', [txt('24h客服接待')], { kookLink: 'https://kook.vip/dp991X', kookLabel: '24h客服接待' }, '24h客服接待')]),
    ])
    expect(serializeKookDom(dom)).toBe(
      `${emojis[0].code}  **玩神电竞**\n \n[24h客服接待](https://kook.vip/dp991X)`,
    )

    const t = await setup()
    expect((await t.cs.request('/admin/kook/emojis')).code).toBe(403)
    const list = await t.admin.get('/admin/kook/emojis')
    expect(list.guildId).toBe(GUILD_ID)
    expect(list.items).toHaveLength(2)
    expect(list.items[1]).toMatchObject({
      name: '02d6f3ea',
      code: `(emj)02d6f3ea(emj)[${GUILD_ID}/zeN9u48EX600k00k]`,
      src: `https://img.kookapp.cn/emojis/${GUILD_ID}/zeN9u48EX600k00k.png`,
    })

    t.kook.emojiFailures.push((json) => json({ code: 40300, message: '无权查看' }, { status: 403 }))
    const failed = await t.admin.request('/admin/kook/emojis')
    expect(failed.code).toBe(502)
  })

  it('v7 数据库启动时自动升级至 v8 并创建 kook_welcomes 表', async () => {
    const temp = realpathSync(tmpdir())
    const root = mkdtempSync(join(temp, 'h5-shop-v7-upgrade-'))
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
        sql.exec('PRAGMA user_version=7')
      } finally {
        sql.close()
      }

      const server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
      try {
        expect(server.db.sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
        const table = server.db.sql.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='kook_welcomes'").get()
        expect(table?.name).toBe('kook_welcomes')
      } finally {
        await server.close()
      }
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  })
})

describe('KOOK 新人欢迎：欢迎频道 @ 新人', () => {
  it('频道卡片和私信同一内容，第一行 @ 新人；用户 ID 不合法或没有内容时不生成', () => {
    const dm = JSON.parse(welcomeCard({ content: DEFAULT_WELCOME_CONTENT, image: DEFAULT_WELCOME_IMAGE }))
    const ch = JSON.parse(welcomeChannelCard({ content: DEFAULT_WELCOME_CONTENT, image: DEFAULT_WELCOME_IMAGE, userId: '5001' }))
    expect(ch[0]).toMatchObject({ type: 'card', theme: 'invisible', size: 'lg' })
    expect(ch[0].modules[0].text).toEqual({ type: 'kmarkdown', content: '(met)5001(met)\n' + DEFAULT_WELCOME_CONTENT })
    expect(ch[0].modules.slice(1)).toEqual(dm[0].modules.slice(1))
    expect(dm[0].modules[0].text.content).not.toContain('(met)')

    // 只有配图时，@ 单独成一段
    const imageOnly = JSON.parse(welcomeChannelCard({ content: '', image: DEFAULT_WELCOME_IMAGE, userId: '5001' }))
    expect(imageOnly[0].modules[0].text.content).toBe('(met)5001(met)')
    expect(welcomeChannelCard({ content: DEFAULT_WELCOME_CONTENT, image: '', userId: 'all' })).toBe('')
    expect(welcomeChannelCard({ content: DEFAULT_WELCOME_CONTENT, image: '', userId: '' })).toBe('')
    expect(welcomeChannelCard({ content: ' ', image: '', userId: '5001' })).toBe('')
  })

  it('开启后私信之外在欢迎频道 @ 新人发一次；退服重进和重启都不重复；默认不开启时不往频道发', async () => {
    const off = await setup()
    await off.join('5101')
    await until(() => off.rows()[0]?.status === 'sent', '默认只发私信')
    await wait(30)
    expect(off.posts()).toHaveLength(0)
    expect((await off.admin.get('/admin/kook/status')).welcome.channelEnabled).toBe(false)
    await shop.close()

    const t = await setup({ welcomeChannelId: WELCOME_CHANNEL })
    expect((await t.admin.get('/admin/kook/status')).welcome.channelEnabled).toBe(true)
    await t.join('5001')
    await until(() => t.posts().length === 1, '频道欢迎发出')
    expect(t.dms()).toHaveLength(1)
    expect(t.posts()[0].body).toMatchObject({ type: 10, target_id: WELCOME_CHANNEL })
    expect(t.posts()[0].body.content).toContain('(met)5001(met)')
    expect(t.posts()[0].body.content).toContain('玩神电竞陪玩店')
    expect(t.dms()[0].body.content).not.toContain('(met)')
    expect(t.rows()[0].status).toBe('sent')
    expect((await t.admin.get('/admin/kook/status')).welcome.channelLastSentAt).toBeGreaterThan(0)

    await t.join('5001', { eventId: 'evt-rejoin' })
    await shop.restart()
    await t.socket()
    await t.join('5001', { eventId: 'evt-after-restart' })
    await wait(50)
    expect(t.posts()).toHaveLength(1)
  })

  it('私信被拒收也照样在频道欢迎；机器人账号不欢迎；频道发送失败不影响私信记录并在状态里提示', async () => {
    const t = await setup({ welcomeChannelId: WELCOME_CHANNEL, bots: new Set(['5202']) })
    t.kook.dmFailures.push((json) => json({ code: 40300, message: '对方关闭了私信' }, { status: 403 }))
    await t.join('5201')
    await until(() => t.posts().length === 1, '拒收私信后仍在频道欢迎')
    expect(t.rows().find((r) => r.user_id === '5201').status).toBe('blocked')
    expect(t.posts()[0].body.content).toContain('(met)5201(met)')

    await t.join('5202')
    await until(() => t.rows().find((r) => r.user_id === '5202')?.status === 'skipped', '机器人跳过')
    await wait(30)
    expect(t.posts()).toHaveLength(1)

    t.kook.messageFailures.push((json) => json({ code: 40300, message: '没有在该频道发言的权限' }, { status: 403 }))
    await t.join('5203')
    await until(async () => (await t.admin.get('/admin/kook/status')).welcome.channelLastError, '频道失败记入状态')
    expect(t.rows().find((r) => r.user_id === '5203').status).toBe('sent')
    expect((await t.admin.get('/admin/kook/status')).welcome.channelLastError).toContain('权限')

    // 下一次成功后清掉错误提示
    await t.join('5204')
    await until(async () => !(await t.admin.get('/admin/kook/status')).welcome.channelLastError, '成功后清除错误')
    expect(t.posts().at(-1).body.content).toContain('(met)5204(met)')
  })

  it('频道卡片第一行用随机欢迎语：{user} 换成 @，没写 {user} 时 @ 放开头，按普通文字转义；私信卡片不受影响', () => {
    const first = (greeting) => JSON.parse(welcomeChannelCard({ content: '正文', image: '', userId: '5001', greeting }))[0].modules[0].text.content
    expect(first('欢迎 {user} 来到玩神电竞！')).toBe('欢迎 (met)5001(met) 来到玩神电竞！\n正文')
    expect(first('{user} 上线了，{user} 再次上线')).toBe('(met)5001(met) 上线了，(met)5001(met) 再次上线\n正文')
    expect(first('大家好呀')).toBe('(met)5001(met) 大家好呀\n正文')
    expect(first('{user} 发起了 *挑战 (met)all(met)')).toBe('(met)5001(met) 发起了 \\*挑战 \\(met\\)all\\(met\\)\n正文')
    expect(first('   ')).toBe('(met)5001(met)\n正文')
    expect(welcomeCard({ content: '正文', image: '' })).not.toContain('(met)')
  })

  it('欢迎语库默认预置 188 句精选欢迎语（旧库自动补齐、清空后保留为空）；保存时去掉空行和重复、限制长度和数量，进服随机抽句且私信不带欢迎语', async () => {
    expect(DEFAULT_WELCOME_CHANNEL_LINES).toHaveLength(188)
    expect(new Set(DEFAULT_WELCOME_CHANNEL_LINES).size).toBe(188)
    expect(DEFAULT_WELCOME_CHANNEL_LINES.every((l) => l === l.replace(/\s+/g, ' ').trim() && l.includes('{user}') && [...l].length <= 100)).toBe(true)
    expect(kookSettings({ kook: {} }).welcomeChannelLines).toEqual(DEFAULT_WELCOME_CHANNEL_LINES)
    expect(kookSettings({ kook: { welcomeChannelLines: [] } }).welcomeChannelLines).toEqual([])

    const t = await setup({ welcomeChannelId: WELCOME_CHANNEL })
    expect((await t.admin.get('/admin/settings')).kook.welcomeChannelLines).toEqual(DEFAULT_WELCOME_CHANNEL_LINES)
    const save = (lines) => t.admin.request('/admin/settings', { method: 'POST', body: { kook: { welcomeChannelLines: lines } } })
    expect((await save('一句')).message).toMatch(/格式错误/)
    expect((await save(['x'.repeat(101)])).message).toMatch(/100 个字/)
    expect((await save(Array.from({ length: 301 }, (_, i) => '第 ' + i + ' 句 {user}'))).message).toMatch(/300 句/)

    await t.admin.post('/admin/settings', { kook: { welcomeChannelLines: ['  欢迎 {user} 来到玩神电竞！ ', '', '欢迎 {user} 来到玩神电竞！', '{user} 上线了'] } })
    expect((await t.admin.get('/admin/settings')).kook.welcomeChannelLines).toEqual(['欢迎 {user} 来到玩神电竞！', '{user} 上线了'])

    const firstLine = (post) => JSON.parse(post.body.content)[0].modules[0].text.content.split('\n')[0]
    for (const [i, uid] of ['5301', '5302', '5303', '5304'].entries()) {
      await t.join(uid)
      await until(() => t.posts().length === i + 1, uid + ' 频道欢迎')
    }
    const lines = t.posts().map(firstLine)
    for (const [i, uid] of ['5301', '5302', '5303', '5304'].entries()) {
      expect([`欢迎 (met)${uid}(met) 来到玩神电竞！`, `(met)${uid}(met) 上线了`]).toContain(lines[i])
    }
    // 两句的库：相邻两位新人一定抽到不同的句子
    const kinds = lines.map((l) => l.startsWith('欢迎'))
    expect(kinds[0]).not.toBe(kinds[1])
    expect(kinds[1]).not.toBe(kinds[2])
    expect(kinds[2]).not.toBe(kinds[3])
    for (const dm of t.dms()) {
      expect(dm.body.content).not.toContain('来到玩神电竞！')
      expect(dm.body.content).not.toContain('上线了')
    }

    // 显式清空保存后不会回填默认预设，第一行只 @ 新人
    await t.admin.post('/admin/settings', { kook: { welcomeChannelLines: [] } })
    expect((await t.admin.get('/admin/settings')).kook.welcomeChannelLines).toEqual([])
    await t.join('5305')
    await until(() => t.posts().length === 5, '5305 频道欢迎')
    expect(firstLine(t.posts()[4])).toBe('(met)5305(met)')
  })

  it('设置校验欢迎频道 ID，频道测试发到已保存的欢迎频道并 @ 指定用户，不写去重表', async () => {
    const t = await setup()
    expect((await t.admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { welcomeChannelEnabled: true, welcomeChannelId: '' } },
    })).message).toMatch(/欢迎频道/)
    expect((await t.admin.request('/admin/settings', {
      method: 'POST',
      body: { kook: { welcomeChannelEnabled: true, welcomeChannelId: 'abc' } },
    })).message).toMatch(/频道 ID/)

    // 没有保存欢迎频道时不能做频道测试
    expect((await t.admin.request('/admin/kook/welcome/test', { method: 'POST', body: { channel: true } })).message).toMatch(/欢迎频道/)

    await t.admin.post('/admin/settings', { kook: { welcomeChannelEnabled: true, welcomeChannelId: WELCOME_CHANNEL, welcomeChannelName: '欢迎来到玩神电竞' } })
    const saved = await t.admin.get('/admin/settings')
    expect(saved.kook).toMatchObject({ welcomeChannelEnabled: true, welcomeChannelId: WELCOME_CHANNEL, welcomeChannelName: '欢迎来到玩神电竞' })

    await t.admin.post('/admin/kook/welcome/test', { channel: true })
    await until(() => t.posts().length === 1, '频道测试发出')
    expect(t.posts()[0].body).toMatchObject({ type: 10, target_id: WELCOME_CHANNEL })
    expect(t.posts()[0].body.content).toContain('(met)3001(met)')
    expect(t.dms()).toHaveLength(0)
    expect(t.rows()).toHaveLength(0)
    await until(async () => (await t.admin.get('/admin/kook/status')).welcome.lastTest?.ok, '测试结果')
    expect((await t.admin.get('/admin/kook/status')).welcome.lastTest.message).toContain('欢迎频道')

    // 客服无权调用
    expect((await t.cs.request('/admin/kook/welcome/test', { method: 'POST', body: { channel: true } })).code).toBe(403)
  })
})
