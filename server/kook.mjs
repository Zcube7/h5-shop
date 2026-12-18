// KOOK 派单机器人：订单变化时与业务同一事务写入待发队列，提交后发送或更新卡片，并接收卡片按钮点击。
// 机器人令牌只从环境变量或数据目录下的 kook.token 读取，不写入数据库、设置、备份或日志。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { kookSettings } from '../src/mock/seed.js'
import { fail } from '../src/mock/util.js'
import { createClickHandler } from './kook-actions.mjs'
import { loadChannelMembers, loadChannels, putGuildMembers, updateChannelUser } from './kook-channels.mjs'
import { applyMemberSync, memberPlan, normalizeMembers } from './kook-members.mjs'
import { refOf, renderCard, testCard } from './kook-cards.mjs'
import { createReports } from './kook-reports.mjs'
import { createGateway, KOOK_API } from './kook-gateway.mjs'
import { createRoleSyncHandler, listRoleSyncRecords, loadGuildRoles, ROLE_TASK_STATUSES, validateTestCardInput } from './kook-roles.mjs'
import { createWorkbenchPublisher, workbenchStatus } from './kook-workbench.mjs'
import { attachMemberNames, createWelcomeHandler, listWelcomeRecords, WELCOME_STATUSES } from './kook-welcome.mjs'
import { createKookStats } from './kook-stats.mjs'
import { createKookInvites } from './kook-invites.mjs'
import { loadKookVipRoles } from './kook-vip-tags.mjs'

const POLL_MS = 5000
const BATCH = 20
const BACKOFF = [10e3, 60e3, 5 * 60e3, 30 * 60e3, 30 * 60e3]
export const MAX_ATTEMPTS = BACKOFF.length + 1

export class KookError extends Error {
  constructor(message, { retryAt, auth, status, code } = {}) {
    super(message)
    this.name = 'KookError'
    this.retryAt = retryAt
    this.auth = !!auth
    this.status = status
    this.code = code
  }
}

/** 读取令牌。返回 { token, error }，格式不对时不启动机器人。 */
export function readToken(root, env = process.env) {
  const file = join(root, 'kook.token')
  const raw = env.SHOP_KOOK_TOKEN ?? (existsSync(file) ? readFileSync(file, 'utf8') : '')
  const token = String(raw).trim()
  if (!token) return { token: '' }
  if (!/^[\w./+=-]{8,256}$/.test(token)) return { token: '', error: 'KOOK 机器人令牌格式不正确，请重新复制' }
  return { token }
}

function decodeImage(dataUrl) {
  const match = typeof dataUrl === 'string' && /^data:image\/(jpeg|png|webp|gif);base64,([a-zA-Z0-9+/]+={0,2})$/.exec(dataUrl)
  if (!match) fail(400, '请上传 8MB 以内的有效 JPG、PNG、WebP 或 GIF 图片')
  const [, type, raw] = match
  const data = Buffer.from(raw, 'base64')
  const valid = data.length >= 16 && data.length <= 8 * 1024 * 1024 && data.toString('base64') === raw && (
    (type === 'png' && data.subarray(0, 8).toString('hex') === '89504e470d0a1a0a')
    || (type === 'jpeg' && data.subarray(0, 3).toString('hex') === 'ffd8ff')
    || (type === 'webp' && data.toString('ascii', 0, 4) === 'RIFF' && data.toString('ascii', 8, 12) === 'WEBP')
    || (type === 'gif' && ['GIF87a', 'GIF89a'].includes(data.toString('ascii', 0, 6)))
  )
  if (!valid) fail(400, '请上传 8MB 以内的有效 JPG、PNG、WebP 或 GIF 图片')
  return { data, mime: 'image/' + type, filename: 'welcome.' + (type === 'jpeg' ? 'jpg' : type) }
}

export function kookClient({ token, fetch, now = Date.now }) {
  async function parseResponse(res) {
    if (res.status === 429) {
      const reset = Number(res.headers.get('x-rate-limit-reset'))
      throw new KookError('KOOK 限流', { retryAt: now() + (Number.isFinite(reset) && reset > 0 ? reset * 1000 : 60e3) })
    }
    const json = await res.json().catch(() => null)
    const codeSuffix = json?.code != null ? ` (code ${json.code})` : ''
    if (res.status === 401 || res.status === 403 || [401, 403, 40100, 40101, 40102, 40103, 40300].includes(json?.code)) {
      throw new KookError(`令牌无效或机器人没有权限：${json?.message || res.status}${codeSuffix}`, { auth: true, status: res.status, code: json?.code })
    }
    if (!res.ok || !json || json.code !== 0) {
      throw new KookError(`KOOK 返回错误：${json?.message || res.status}${codeSuffix}`, { status: res.status, code: json?.code })
    }
    return json.data
  }

  async function request(method, path, body, query) {
    let res
    try {
      const url = KOOK_API + path + (query ? '?' + new URLSearchParams(query) : '')
      res = await fetch(url, method === 'GET'
        ? { method, headers: { Authorization: 'Bot ' + token }, signal: AbortSignal.timeout(15000) }
        : {
            method,
            headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(15000),
          })
    } catch (error) {
      throw new KookError('无法连接 KOOK：' + (error.cause?.code || error.name))
    }
    return parseResponse(res)
  }

  const call = (path, body) => request('POST', path, body)
  // 只读接口：服务器列表、服务器信息（含角色名称）、成员列表
  call.get = (path, query) => request('GET', path, undefined, query)
  call.upload = async (path, { data, mime, filename }) => {
    const form = new FormData()
    form.append('file', new Blob([data], { type: mime }), filename)
    let res
    try {
      res = await fetch(KOOK_API + path, {
        method: 'POST',
        headers: { Authorization: 'Bot ' + token },
        body: form,
        signal: AbortSignal.timeout(30000),
      })
    } catch (error) {
      throw new KookError('无法连接 KOOK：' + (error.cause?.code || error.name))
    }
    return parseResponse(res)
  }
  return call
}

const MEMBER_TTL = 30 * 60e3
const MAX_PAGES = 40 // 每页 50 人，最多 2000 人

/** 读取机器人所在服务器的成员和角色名称。guildId 为空时按设置、频道所在服务器、第一个服务器的顺序选。 */
export async function loadGuildMembers(call, { guildId, settings }) {
  const guilds = ((await call.get('/guild/list', { page_size: 50 }))?.items || []).map((g) => ({ id: String(g.id), name: g.name }))
  const has = (id) => guilds.some((g) => g.id === id)
  let id = has(guildId) ? guildId : has(settings.guildId) ? settings.guildId : ''
  if (!id) {
    const channel = settings.boosterChannelId || settings.csChannelId
    if (channel) {
      try { id = String((await call.get('/channel/view', { target_id: channel }))?.guild_id || '') } catch { id = '' }
    }
    if (!has(id)) id = guilds[0]?.id || ''
  }
  if (!id) throw new KookError('机器人还没有加入任何 KOOK 服务器')
  const view = await call.get('/guild/view', { guild_id: id })
  const roles = new Map((view?.roles || []).map((r) => [String(r.role_id), String(r.name)]))
  const items = []
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await call.get('/guild/user-list', { guild_id: id, page, page_size: 50 })
    items.push(...(data?.items || []))
    if (page >= (data?.meta?.page_total || 1)) break
  }
  return { guilds, guildId: id, guildName: view?.name || guilds.find((g) => g.id === id)?.name || '', members: normalizeMembers(items, roles) }
}

export function createKookBot({
  db, api, root = db.root, publicOrigin = () => null, env = process.env,
  fetch = globalThis.fetch, WebSocket = globalThis.WebSocket, now = Date.now, log = console, timers = globalThis, welcomePaceMs,
  stats: statsOptions = {},
}) {
  const { sql } = db
  const { token, error: tokenError } = readToken(root, env)
  const state = { gateway: token ? 'connecting' : 'off', paused: '', lastError: '', lastTest: null }
  const testCards = new Map()
  let draining = false, again = false, closed = false, poll = null, gateway = null
  // 成员快照只在内存里，30 分钟后过期。status：idle | loading | ready | error
  let roster = { status: 'idle', guilds: [] }
  const channelCache = new Map()
  const welcomeNames = new Map()

  const settings = () => kookSettings(db.load('settings'))
  const loadOrder = (id) => db.load('orders').find((o) => o.id === id)
  const staffById = () => new Map(db.load('staff').map((s) => [s.id, s]))
  const env_ = () => ({ staffById: staffById(), origin: publicOrigin() || null, kook: settings() })
  const call = token ? kookClient({ token, fetch, now }) : null
  const publishWorkbench = call ? createWorkbenchPublisher({ db, call, now, isClosed: () => closed }) : null
  const reports = createReports({ db, call, now, log, timers })
  const welcome = call ? createWelcomeHandler({ db, call, now, log, timers, ...(welcomePaceMs !== undefined && { paceMs: welcomePaceMs }) }) : null
  const roleSync = createRoleSyncHandler({
    db,
    call,
    channelCache,
    now,
    log,
    onPause: (msg) => { state.paused = msg },
  })
  // KOOK 看板定时采集。SHOP_KOOK_STATS=off 或 stats: false 时不采集（测试默认关闭定时器，按需手动调用）。
  const stats = call && statsOptions !== false && env.SHOP_KOOK_STATS !== 'off'
    ? createKookStats({ db, call, now, log, timers, share: (guildId, fresh, at) => putGuildMembers(channelCache, guildId, fresh, at), ...statsOptions })
    : null
  // 推广渠道（邀请链接统计）跟着看板一起开关，用看板最近一次采到的成员名单把被邀请的人对上。
  const invites = stats ? createKookInvites({ db, call, now, log, timers, membersOf: () => stats.latestMembers(), ...(statsOptions.invites || {}) }) : null
  // KOOK 接口出错时给后台一句能看懂的话，不当成服务故障。
  const kookAsync = (fn) => ({
    __async: async () => {
      try {
        return await fn()
      } catch (error) {
        if (error instanceof KookError) fail(502, error.message)
        throw error
      }
    },
  })
  const needInvites = () => invites || fail(409, call ? '看板采集已关闭（SHOP_KOOK_STATS=off），推广渠道也不可用' : tokenError || '服务端还没有配置 KOOK 机器人令牌')
  // 按钮还能用的卡片，以及每种卡片的最新一轮，都跟随订单状态更新，例如开放报名后订单又被取消。
  // 更早轮次的卡片（改派前的派单、退回后重新开放前的报名）失效后保持原样。
  const following = (card, o) => !card.closed || card.ref === refOf(card.kind, o)

  // —— 入队：在订单写入的同一事务里执行，只做本地写入 ——
  function enqueue(old, o, t) {
    const k = settings()
    if (!k.enabled || !o.offlineService) return
    const add = (kind) => sql.prepare('INSERT OR IGNORE INTO kook_outbox(order_id,kind,version,created_at,next_at) VALUES(?,?,?,?,?)')
      .run(o.id, kind, o.version, t, t)
    if (!old && o.status === 'dispatching' && k.csChannelId) add('created')
    if (o.releasedAt != null && o.releasedAt !== old?.releasedAt && k.boosterChannelId) add('released')
    if (o.dispatchedAt != null && o.dispatchedAt !== old?.dispatchedAt && o.status === 'assigned' && k.boosterChannelId) add('dispatched')
    // 订单还有要跟随的卡片时，每次变化都排一次刷新。发送时按最新状态生成，内容没变就不调用 KOOK。
    if (old && sql.prepare('SELECT kind,ref,closed FROM kook_cards WHERE order_id=?').all(o.id).some((c) => following(c, o))) add('refresh')
  }

  function settle(row, status, error = '') {
    sql.prepare('UPDATE kook_outbox SET status=?,last_error=?,sent_at=? WHERE id=?')
      .run(status, error || null, status === 'sent' ? now() : null, row.id)
  }

  function retryLater(row, error) {
    const attempts = row.attempts + 1
    state.lastError = error.message
    if (error.auth) {
      state.paused = error.message
      sql.prepare('UPDATE kook_outbox SET last_error=? WHERE id=?').run(error.message, row.id)
      return
    }
    if (attempts >= MAX_ATTEMPTS) {
      sql.prepare("UPDATE kook_outbox SET status='failed',attempts=?,last_error=? WHERE id=?").run(attempts, error.message, row.id)
      return
    }
    const at = error.retryAt ?? now() + BACKOFF[attempts - 1]
    sql.prepare('UPDATE kook_outbox SET attempts=?,next_at=?,last_error=? WHERE id=?').run(attempts, at, error.message, row.id)
  }

  async function refresh(o) {
    const cards = sql.prepare('SELECT * FROM kook_cards WHERE order_id=?').all(o.id).filter((card) => following(card, o))
    const e = env_()
    for (const card of cards) {
      const view = renderCard(card.kind, o, card, e)
      if (view.digest !== card.digest) await call('/message/update', { msg_id: card.msg_id, content: view.content })
      sql.prepare('UPDATE kook_cards SET digest=?,closed=? WHERE msg_id=?').run(view.digest, view.live ? 0 : 1, card.msg_id)
    }
  }

  async function deliver(row) {
    const o = loadOrder(row.order_id)
    const k = settings()
    if (!o) return settle(row, 'skipped')
    try {
      if (row.kind === 'refresh') {
        await refresh(o)
        return settle(row, 'sent')
      }
      const channel = row.kind === 'created' ? k.csChannelId : k.boosterChannelId
      const ref = refOf(row.kind, o)
      // 订单已进入下一步（例如开放报名后已派出），不再补发过时的卡片。
      const view = renderCard(row.kind, o, { ref }, env_())
      if (!k.enabled || !channel || ref == null || !view.live) return settle(row, 'skipped')
      if (sql.prepare('SELECT 1 FROM kook_cards WHERE order_id=? AND kind=? AND ref=?').get(o.id, row.kind, ref)) return settle(row, 'skipped')
      const data = await call('/message/create', { type: 10, target_id: channel, content: view.content })
      if (typeof data?.msg_id !== 'string') throw new KookError('KOOK 没有返回消息编号')
      sql.prepare('INSERT INTO kook_cards(msg_id,order_id,kind,channel_id,version,ref,digest,sent_at) VALUES(?,?,?,?,?,?,?,?)')
        .run(data.msg_id, o.id, row.kind, channel, o.version, ref, view.digest, now())
      settle(row, 'sent')
    } catch (error) {
      if (error instanceof KookError) return retryLater(row, error)
      log.error('KOOK 卡片处理异常', error.message)
      settle(row, 'failed', '内部错误：' + error.message)
    }
  }

  async function drain() {
    if (!call || closed) return
    if (draining) { again = true; return }
    draining = true
    try {
      do {
        again = false
        if (state.paused) break
        const rows = sql.prepare("SELECT * FROM kook_outbox WHERE status='queued' AND next_at<=? ORDER BY id LIMIT ?").all(now(), BATCH)
        for (const row of rows) {
          if (state.paused || closed) break
          await deliver(row)
        }
        const moreRoles = await roleSync.drainBatch(() => Boolean(state.paused || closed))
        if (rows.length === BATCH || moreRoles) again = true
      } while (again && !closed)
    } catch (error) {
      log.error('KOOK 消息发送异常', error.message)
    } finally {
      draining = false
    }
  }

  async function reply(channel, userId, content) {
    // 缺少明确接收人时禁止发出。失败后也不能退回为全频道消息。
    if (!/^[1-9]\d{0,19}$/.test(userId) || !channel) return
    try {
      // 纯文字临时消息，只有点击人能看到，不解析任何 KMarkdown。
      await call('/message/create', { type: 1, target_id: channel, temp_target_id: userId, content: String(content) })
    } catch (error) {
      log.warn('KOOK 回复点击人失败', error.code || error.status || '请求异常')
    }
  }

  async function test() {
    const k = settings()
    const channels = [...new Set([k.csChannelId, k.boosterChannelId].filter(Boolean))]
    const at = now()
    try {
      if (!channels.length) throw new KookError('请先填写频道 ID')
      for (const channel of channels) {
        const data = await call('/message/create', { type: 10, target_id: channel, content: testCard(db.load('settings').shopName, at) })
        if (data?.msg_id) testCards.set(data.msg_id, channel)
      }
      state.lastTest = { at, ok: true, message: `已发送到 ${channels.length} 个频道` }
      if (state.paused) state.paused = ''
    } catch (error) {
      if (!(error instanceof KookError)) throw error
      state.lastTest = { at, ok: false, message: error.message }
      if (error.auth) state.paused = error.message
    }
  }

  const bot = {
    ready: !!token,
    workbench(data) {
      if (!publishWorkbench) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      return publishWorkbench(data)
    },
    kick() { if (call && !closed) setImmediate(drain) },
    status() {
      const k = settings()
      const count = (status) => sql.prepare('SELECT count(*) AS n FROM kook_outbox WHERE status=?').get(status).n
      const last = sql.prepare("SELECT last_error FROM kook_outbox WHERE last_error IS NOT NULL ORDER BY id DESC LIMIT 1").get()
      return {
        available: true, tokenConfigured: !!token, tokenError: tokenError || '', enabled: k.enabled,
        boosterChannelId: k.boosterChannelId, workbench: workbenchStatus(k),
        gateway: state.gateway, paused: state.paused, queued: count('queued'), failed: count('failed'),
        lastError: state.lastError || last?.last_error || '', lastTest: state.lastTest,
        reports: reports.status(),
        welcome: welcome ? welcome.status() : {
          enabled: k.welcomeEnabled, pending: 0, sent: 0, blocked: 0, failed: 0, lastError: '', lastTest: null,
          channelEnabled: !!(k.welcomeChannelEnabled && k.welcomeChannelId), channelLastError: '', channelLastSentAt: null,
        },
        roleSync: roleSync.status(),
      }
    },
    // 只能在请求事务内调用：把失败的消息和身份权限同步任务放回队列，并解除暂停。
    retry() {
      state.paused = ''
      const cards = sql.prepare("UPDATE kook_outbox SET status='queued',attempts=0,next_at=? WHERE status IN ('queued','failed')").run(now()).changes
      return cards + roleSync.retry()
    },
    test() {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      setImmediate(() => test().catch((error) => log.error('KOOK 测试失败', error.message)))
    },
    // 欢迎私信记录。没配令牌时也能看，只是不显示昵称。
    welcomeRecords({ status = '', page = 1, pageSize = 20 } = {}) {
      if (status && !WELCOME_STATUSES.includes(status)) fail(400, '状态筛选不正确')
      const result = listWelcomeRecords(sql, { status, page, pageSize })
      if (!call || !result.items.length) return result
      return { __async: async () => ({ ...result, items: await attachMemberNames(call, result.items, welcomeNames, now) }) }
    },
    testWelcome(userId, { channel = false } = {}) {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      if (!/^\d{1,20}$/.test(userId || '')) {
        fail(400, channel ? '请先绑定你的 KOOK 账号，或输入测试时要 @ 的 KOOK 用户 ID' : '请先绑定你的 KOOK 账号，或输入要接收测试私信的 KOOK 用户 ID')
      }
      const k = settings()
      if (!String(k.welcomeContent || '').trim() && !String(k.welcomeImage || '').trim()) fail(400, '请先填写欢迎文案或配图链接')
      if (channel && !k.welcomeChannelId) fail(400, '请先选择并保存欢迎频道')
      setImmediate(() => welcome.sendTest(userId, { channel }).catch((error) => log.error('KOOK 欢迎测试失败', error.message)))
    },
    uploadAsset(dataUrl) {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      const file = decodeImage(dataUrl)
      return {
        __async: async () => {
          try {
            const data = await call.upload('/asset/create', file)
            if (typeof data?.url !== 'string' || !/^https:\/\/\S+$/.test(data.url)) {
              fail(502, 'KOOK 未返回有效的图片链接')
            }
            return { url: data.url }
          } catch (error) {
            if (error instanceof KookError) fail(502, error.message)
            throw error
          }
        },
      }
    },
    listEmojis(guildId = '') {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      const k = settings()
      const target = String(guildId || '').trim() || k.welcomeGuildId || k.guildId
      if (target && !/^\d{1,20}$/.test(target)) fail(400, '服务器 ID 格式不正确')
      if (!target) return { guildId: '', items: [] }
      return {
        __async: async () => {
          try {
            const data = await call.get('/guild-emoji/list', { guild_id: target, page_size: 50 })
            const items = (data?.items || []).map((e) => {
              const id = String(e.id || '')
              const name = String(e.name || 'emoji')
              return {
                id,
                name,
                code: `(emj)${name}(emj)[${id}]`,
                src: `https://img.kookapp.cn/emojis/${id}.png`,
                gifSrc: `https://img.kookapp.cn/emojis/${id}.gif`,
              }
            })
            return { guildId: target, items }
          } catch (error) {
            if (error instanceof KookError) fail(502, error.message)
            throw error
          }
        },
      }
    },
    // 在请求事务里只登记状态，提交后在后台读取，页面轮询 members()。
    fetchMembers(guildId = '') {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      if (roster.status === 'loading') return
      const guilds = roster.guilds
      roster = { status: 'loading', guilds, startedAt: now() }
      setImmediate(() => loadGuildMembers(call, { guildId, settings: settings() })
        .then((data) => { if (!closed) roster = { status: 'ready', ...data, fetchedAt: now(), expiresAt: now() + MEMBER_TTL } })
        .catch((error) => {
          if (!closed) roster = { status: 'error', guilds, error: error.message }
          log.error('KOOK 成员读取失败', error.message)
        }))
    },
    members() {
      if (roster.status === 'ready' && now() > roster.expiresAt) roster = { status: 'idle', guilds: roster.guilds, expired: true }
      return roster
    },
    listChannels({ guildId = '', channelIds = [] } = {}) {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      if (guildId && !/^\d{1,20}$/.test(guildId)) fail(400, '服务器 ID 格式不正确')
      const ids = channelIds.filter(Boolean).slice(0, 10)
      if (ids.some((id) => !/^\d{1,20}$/.test(id))) fail(400, '频道 ID 应为 1 ~ 20 位数字')
      const k = settings()
      return {
        __async: async () => {
          try {
            return await loadChannels(call, { guildId, channelIds: ids, settings: k })
          } catch (error) {
            if (error instanceof KookError) fail(502, error.message)
            throw error
          }
        },
      }
    },
    vipRoles({ guildId = '' } = {}) {
      if (guildId && !/^\d{1,20}$/.test(guildId)) fail(400, '服务器 ID 格式不正确')
      if (!call) {
        return {
          tokenConfigured: false,
          tokenError: tokenError || '',
          guilds: [],
          guildId: '',
          guildName: '',
          roles: [],
          matched: {},
        }
      }
      const k = settings()
      return {
        __async: async () => {
          try {
            return await loadKookVipRoles(call, { guildId, settings: k })
          } catch (error) {
            if (error instanceof KookError) fail(502, error.message)
            throw error
          }
        },
      }
    },
    channelMembers({ channelId = '', kind = '', refresh = false } = {}) {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      if (!/^\d{1,20}$/.test(channelId)) fail(400, '频道 ID 应为 1 ~ 20 位数字')
      if (kind && kind !== 'cs' && kind !== 'booster') fail(400, '频道类型不正确')
      const staff = db.load('staff')
      return {
        __async: async () => {
          try {
            return await loadChannelMembers(call, { channelId, kind, staff, cache: channelCache, refresh, now })
          } catch (error) {
            if (error instanceof KookError) fail(502, error.message)
            throw error
          }
        },
      }
    },
    updateChannelUser({ channelId = '', userId = '', action = '' } = {}) {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      if (!/^\d{1,20}$/.test(channelId)) fail(400, '频道 ID 应为 1 ~ 20 位数字')
      if (!/^\d{1,20}$/.test(userId)) fail(400, 'KOOK 用户 ID 应为 1 ~ 20 位数字')
      if (!['allow', 'deny', 'remove'].includes(action)) fail(400, '不支持的频道权限操作')
      return {
        __async: async () => updateChannelUser(call, { channelId, userId, action }),
      }
    },
    listRoles(guildId = '') {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      const target = String(guildId || '').trim()
      if (target && !/^\d{1,20}$/.test(target)) fail(400, '服务器 ID 格式不正确')
      const k = settings()
      return {
        __async: async () => {
          try {
            return await loadGuildRoles(call, { guildId: target, settings: k })
          } catch (error) {
            if (error instanceof KookError) fail(502, error.message)
            throw error
          }
        },
      }
    },
    roleSyncRecords({ status = '', kind = '', page = 1, pageSize = 20 } = {}) {
      if (status && !ROLE_TASK_STATUSES.includes(status)) fail(400, '状态筛选不正确')
      if (kind && !['vip_upgrade', 'booster_rank', 'staff_disable', 'staff_role'].includes(kind)) fail(400, '类型筛选不正确')
      const result = listRoleSyncRecords(sql, { status, kind, page, pageSize })
      if (!call || !result.items.some((it) => it.guildId && it.userId)) return result
      return {
        __async: async () => {
          const indices = []
          const targets = []
          result.items.forEach((it, idx) => {
            if (it.guildId && it.userId) {
              indices.push(idx)
              targets.push(it)
            }
          })
          const enriched = await attachMemberNames(call, targets, welcomeNames, now)
          const items = result.items.map((it) => ({ ...it }))
          indices.forEach((idx, i) => { items[idx] = enriched[i] })
          return { ...result, items }
        },
      }
    },
    testRoleCard({ kind = 'vip', userId = '' } = {}) {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      validateTestCardInput({ kind, userId, settings: settings() })
      setImmediate(() => roleSync.sendTestCard(kind, userId).catch((error) => log.error('KOOK 升级贺卡测试失败', error.message)))
    },
    suppressSync(fn) {
      return roleSync.suppressSync(fn)
    },
    /** KOOK 看板。没有令牌或关掉采集时返回原因。 */
    dashboard({ days = 30 } = {}) {
      if (!call) return { ready: false, reason: tokenError || '服务端还没有配置 KOOK 机器人令牌' }
      if (!stats) return { ready: false, reason: '看板采集已关闭（SHOP_KOOK_STATS=off）' }
      return stats.dashboard({ days })
    },
    refreshDashboard({ days = 30 } = {}) {
      if (!stats) return this.dashboard({ days })
      return { __async: async () => { await stats.refresh(); return stats.dashboard({ days }) } }
    },
    stats,
    invites,
    /** 推广渠道：没配令牌或关了采集时返回原因 */
    inviteList() {
      if (!invites) return { ready: false, reason: call ? '看板采集已关闭（SHOP_KOOK_STATS=off）' : tokenError || '服务端还没有配置 KOOK 机器人令牌' }
      return { ready: true, ...invites.list() }
    },
    inviteDiscover({ force = false } = {}) {
      const inv = needInvites()
      return kookAsync(async () => {
        const d = await inv.discover({ force })
        const tracked = new Set(inv.list().links.map((l) => l.urlCode))
        const items = d.items.filter((i) => !tracked.has(i.urlCode)).sort((a, b) => b.invitees - a.invitees).slice(0, 200)
        return { at: d.at, total: d.total, items, ranking: d.ranking }
      })
    },
    inviteCreate(input) { const inv = needInvites(); return kookAsync(() => inv.create(input)) },
    inviteImport(input) { const inv = needInvites(); return kookAsync(() => inv.importLink(input)) },
    inviteUpdate(input) { return needInvites().update(input) },
    inviteStop(input) { const inv = needInvites(); return kookAsync(() => inv.stop(input)) },
    inviteRefresh() { const inv = needInvites(); return kookAsync(async () => { await inv.refresh(); return { ready: true, ...inv.list() } }) },
    close() {
      closed = true
      timers.clearInterval(poll)
      stats?.close()
      invites?.close()
      reports.close()
      welcome?.close()
      gateway?.close()
      db.setOrderHook(null)
      db.setStaffHook(null)
    },
  }

  if (tokenError) log.warn(tokenError)
  if (call) {
    db.setOrderHook((old, o, t) => {
      enqueue(old, o, t)
      roleSync.onOrderWrite(old, o, t)
    })
    db.setStaffHook((old, st, actor, t) => {
      roleSync.onStaffWrite(old, st, actor, t)
    })
    poll = timers.setInterval(drain, POLL_MS)
    poll.unref?.()
    const onClick = createClickHandler({ db, api, reply, testCards, now, log })
    // 进服事件同时交给看板统计和新人欢迎；统计出错不影响欢迎私信。
    const onJoin = (d) => {
      try { stats?.onJoin(d) } catch (error) { log.error('记录 KOOK 新人进服失败', error.message) }
      return welcome?.onJoin(d)
    }
    gateway = createGateway({ token, fetch, WebSocket, onClick, onJoin, onExit: stats?.onExit, onReport: reports.onMessage, onStatus: (s) => { state.gateway = s }, log, timers, debug: env.SHOP_KOOK_DEBUG === '1' })
    if (statsOptions.autoStart !== false) {
      stats?.start()
      invites?.start()
    }
    bot.kick()
  }
  return bot
}

const dashboardDays = (v) => [7, 30, 90].includes(Number(v)) ? Number(v) : 30

/** 管理员接口。没有配置令牌时也能查看状态，便于排查。 */
export function kookRoutes(db) {
  const bot = () => db.kook || fail(404, '接口不存在')
  return {
    'POST /admin/kook/workbench': (data) => bot().workbench(data),
    'GET /admin/kook/status': () => bot().status(),
    'POST /admin/kook/test': () => { bot().test(); return true },
    'GET /admin/kook/welcome/records': (d) => bot().welcomeRecords({
      status: String(d?.status ?? '').trim(),
      page: Math.max(1, Math.floor(Number(d?.page)) || 1),
      pageSize: Math.min(100, Math.max(10, Math.floor(Number(d?.pageSize)) || 20)),
    }),
    'POST /admin/kook/welcome/test': (d, meta) => {
      const target = String(d?.userId ?? '').trim() || String(meta?.me?.kookId || '')
      bot().testWelcome(target, { channel: d?.channel === true })
      return true
    },
    'POST /admin/kook/asset': (d) => bot().uploadAsset(d?.dataUrl),
    'GET /admin/kook/emojis': (d) => bot().listEmojis(d?.guildId),
    'GET /admin/kook/channels': (d) => bot().listChannels({
      guildId: String(d?.guildId ?? '').trim(),
      channelIds: String(d?.channelIds ?? '').split(',').map((s) => s.trim()).filter(Boolean),
    }),
    'GET /admin/kook/vip-roles': (d) => bot().vipRoles({
      guildId: String(d?.guildId ?? '').trim(),
    }),
    'GET /admin/kook/channel/members': (d) => bot().channelMembers({
      channelId: String(d?.channelId ?? '').trim(),
      kind: String(d?.kind ?? '').trim(),
      refresh: d?.refresh === '1' || d?.refresh === 'true',
    }),
    'POST /admin/kook/channel/user': (d) => bot().updateChannelUser({
      channelId: String(d?.channelId ?? '').trim(),
      userId: String(d?.userId ?? '').trim(),
      action: String(d?.action ?? '').trim(),
    }),
    'GET /admin/kook/roles': (d) => bot().listRoles(d?.guildId),
    'GET /admin/kook/role-sync/records': (d) => bot().roleSyncRecords({
      status: String(d?.status ?? '').trim(),
      kind: String(d?.kind ?? '').trim(),
      page: Math.max(1, Math.floor(Number(d?.page)) || 1),
      pageSize: Math.min(100, Math.max(10, Math.floor(Number(d?.pageSize)) || 20)),
    }),
    'POST /admin/kook/role-sync/test': (d, meta) => {
      const target = String(d?.userId ?? '').trim() || String(meta?.me?.kookId || '')
      bot().testRoleCard({ kind: String(d?.kind ?? 'vip').trim(), userId: target })
      return true
    },
    'POST /admin/kook/retry': () => ({ count: bot().retry() }),
    'GET /admin/kook/dashboard': (d) => bot().dashboard({ days: dashboardDays(d?.days) }),
    'POST /admin/kook/dashboard/refresh': (d) => bot().refreshDashboard({ days: dashboardDays(d?.days) }),
    'GET /admin/kook/invites': () => bot().inviteList(),
    'GET /admin/kook/invites/discover': (d) => bot().inviteDiscover({ force: d?.force === '1' || d?.force === 'true' }),
    'POST /admin/kook/invites/create': (d, meta) => bot().inviteCreate({
      label: d?.label, note: d?.note, channelId: String(d?.channelId ?? '').trim(),
      duration: Number(d?.duration ?? 0), times: Number(d?.times ?? -1), by: meta?.me?.id || null,
    }),
    'POST /admin/kook/invites/import': (d, meta) => bot().inviteImport({ urlCode: d?.urlCode, label: d?.label, note: d?.note, by: meta?.me?.id || null }),
    'POST /admin/kook/invites/update': (d) => bot().inviteUpdate({ urlCode: d?.urlCode, label: d?.label, note: d?.note }),
    'POST /admin/kook/invites/stop': (d) => bot().inviteStop({ urlCode: d?.urlCode }),
    'POST /admin/kook/invites/refresh': () => bot().inviteRefresh(),

    // KOOK 成员同步：开始读取 → 轮询预览 → 应用所选。成员资料只在内存里。
    'POST /admin/kook/members/fetch': ({ guildId }) => {
      const id = guildId == null ? '' : String(guildId).trim()
      if (id && !/^\d{1,20}$/.test(id)) fail(400, '服务器 ID 格式不正确')
      bot().fetchMembers(id)
      return { status: 'loading' }
    },
    'GET /admin/kook/members': () => {
      const r = bot().members()
      const head = { status: r.status, guilds: r.guilds || [], error: r.error || '', expired: !!r.expired }
      if (r.status !== 'ready') return head
      return {
        ...head, guildId: r.guildId, guildName: r.guildName, fetchedAt: r.fetchedAt, expiresAt: r.expiresAt,
        plan: memberPlan(r.members, db.load('staff'), db.load('customers')),
      }
    },
    'POST /admin/kook/members/apply': ({ fetchedAt, bind, create, customers }) => {
      const r = bot().members()
      if (r.status !== 'ready' || r.fetchedAt !== fetchedAt) fail(409, '成员数据已过期或已重新读取，请刷新预览后再应用')
      const plan = memberPlan(r.members, db.load('staff'), db.load('customers'))
      const result = bot().suppressSync(() => applyMemberSync(db, plan, { bind, create, customers }))
      // 记住这次用的服务器，下次默认读取它。
      const settings = db.load('settings')
      if (settings.kook?.guildId !== r.guildId) db.save('settings', { ...settings, kook: { ...kookSettings(settings), guildId: r.guildId } })
      return result
    },
  }
}
