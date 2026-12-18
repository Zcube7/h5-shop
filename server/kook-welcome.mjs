// KOOK 新人进服欢迎私信：监听 joined_guild 事件，按 (guild_id, user_id) 持久化去重后发一次私信卡片。
// 开启欢迎频道时，私信之后再在该频道发同一张卡并 @ 新人；和私信共用同一个去重名额，也只发一次。
import { kookSettings } from '../src/mock/seed.js'
import { welcomeCard, welcomeChannelCard } from './kook-cards.mjs'

const STALE_MS = 10 * 60e3
const MAX_429_RETRIES = 4
const MAX_429_WAIT_MS = 120e3
const BLOCKED_CODES = new Set([403, 40300])

function isBlockedError(error) {
  if (error?.name !== 'KookError') return false
  if (error.status === 403 || BLOCKED_CODES.has(error.code)) return true
  return /私信|拒收|拉黑|屏蔽/.test(error.message || '')
}

export const WELCOME_STATUSES = ['pending', 'sent', 'blocked', 'skipped', 'failed']
const NAME_TTL = 30 * 60e3
const NAME_CACHE_LIMIT = 2000
const NAME_CONCURRENCY = 4

/** 读取真实进服新人的欢迎私信记录（测试私信不在这里）：按进服时间倒序分页，可按状态筛选。 */
export function listWelcomeRecords(sql, { status = '', page = 1, pageSize = 20 } = {}) {
  const where = status ? 'WHERE status=?' : ''
  const args = status ? [status] : []
  const total = Number(sql.prepare(`SELECT count(*) AS n FROM kook_welcomes ${where}`).get(...args).n)
  const rows = sql.prepare(`SELECT guild_id,user_id,status,attempts,created_at,sent_at,last_error FROM kook_welcomes ${where}
    ORDER BY created_at DESC, rowid DESC LIMIT ? OFFSET ?`).all(...args, pageSize, (page - 1) * pageSize)
  const counts = Object.fromEntries([['all', 0], ...WELCOME_STATUSES.map((s) => [s, 0])])
  for (const r of sql.prepare('SELECT status, count(*) AS n FROM kook_welcomes GROUP BY status').all()) {
    counts[r.status] = Number(r.n)
    counts.all += Number(r.n)
  }
  return {
    total, page, pageSize, counts,
    items: rows.map((r) => ({
      guildId: r.guild_id, userId: r.user_id, status: r.status, attempts: Number(r.attempts),
      createdAt: Number(r.created_at), sentAt: r.sent_at == null ? null : Number(r.sent_at), lastError: r.last_error || '',
      nickname: '', username: '', identifyNum: '',
    })),
  }
}

/** 用机器人把记录里的 KOOK 用户 ID 换成昵称：最多 4 个同时查，结果缓存 30 分钟；查不到的留空，不影响列表。 */
export async function attachMemberNames(call, items, cache, now = Date.now) {
  const out = items.map((it) => ({ ...it }))
  let next = 0
  const worker = async () => {
    while (next < out.length) {
      const it = out[next++]
      const key = it.guildId + ':' + it.userId
      let hit = cache.get(key)
      if (!hit || now() - hit.at > NAME_TTL) {
        try {
          const u = await call.get('/user/view', { user_id: it.userId, guild_id: it.guildId })
          hit = { at: now(), nickname: String(u?.nickname || u?.username || ''), username: String(u?.username || ''), identifyNum: String(u?.identify_num || '') }
          cache.delete(key)
          if (cache.size >= NAME_CACHE_LIMIT) cache.delete(cache.keys().next().value)
          cache.set(key, hit)
        } catch {
          hit = null
        }
      }
      if (hit) Object.assign(it, { nickname: hit.nickname, username: hit.username, identifyNum: hit.identifyNum })
    }
  }
  await Promise.all(Array.from({ length: Math.min(NAME_CONCURRENCY, out.length) }, worker))
  return out
}

export function createWelcomeHandler({ db, call, now = Date.now, log = console, timers = globalThis, paceMs = 1000 }) {
  const { sql } = db
  const { setTimeout, clearTimeout } = timers
  // 频道欢迎的结果不入库（kook_welcomes 记的是私信），只保留最近一次，供设置页提示。
  const state = { lastError: '', lastTest: null, channelLastError: '', channelLastSentAt: null }
  const pendingTimers = new Set()
  let selfId = null
  let closed = false
  let lastSendAt = 0
  let queue = Promise.resolve()
  const recentGreetings = []

  // 均匀随机抽一句，避开最近抽过的（句库有 n 句时最多避开 min(10, n-1) 句），连着几位新人不会撞句。
  function pickGreeting(lines) {
    const pool = (Array.isArray(lines) ? lines : []).filter((l) => typeof l === 'string' && l.trim())
    if (!pool.length) return ''
    const avoid = new Set(recentGreetings.slice(-Math.min(10, pool.length - 1)))
    const candidates = pool.filter((l) => !avoid.has(l))
    const pick = (candidates.length ? candidates : pool)[Math.floor(Math.random() * (candidates.length || pool.length))]
    recentGreetings.push(pick)
    if (recentGreetings.length > 20) recentGreetings.shift()
    return pick
  }

  // 启动时收尾上一次异常退出或重启中断的 pending 记录，不自动重发，宁可漏发也不重复。
  sql.prepare("UPDATE kook_welcomes SET status='failed',last_error='重启中断，不确定是否送达' WHERE status='pending'").run()

  function sleep(ms) {
    return new Promise((resolve) => {
      if (closed) return resolve()
      const handle = setTimeout(() => {
        pendingTimers.delete(handle)
        resolve()
      }, ms)
      pendingTimers.add(handle)
    })
  }

  async function getSelfId() {
    if (selfId !== null) return selfId
    try {
      const me = await call.get('/user/me')
      if (me?.id != null) selfId = String(me.id)
    } catch {
      // 忽略拉取自身 ID 失败，避免影响正常用户接收欢迎私信。
    }
    return selfId
  }

  async function isBotUser(guildId, userId) {
    try {
      const user = await call.get('/user/view', { user_id: userId, guild_id: guildId })
      return user?.bot === true
    } catch {
      return false
    }
  }

  function finishRow(guildId, userId, status, attempts, lastError = null, sentAt = null) {
    sql.prepare('UPDATE kook_welcomes SET status=?,attempts=?,sent_at=?,last_error=? WHERE guild_id=? AND user_id=?')
      .run(status, attempts, sentAt, lastError, guildId, userId)
  }

  async function sendWithRateLimit(path, body) {
    let attempts = 0
    while (true) {
      if (closed) return { cancelled: true, attempts }
      if (paceMs > 0 && lastSendAt > 0) {
        const gap = paceMs - (now() - lastSendAt)
        if (gap > 0) await sleep(gap)
        if (closed) return { cancelled: true, attempts }
      }
      attempts += 1
      lastSendAt = now()
      try {
        await call(path, body)
        return { cancelled: false, attempts }
      } catch (error) {
        if (error?.name === 'KookError' && error.retryAt != null && attempts <= MAX_429_RETRIES && !closed) {
          const delay = Math.max(100, Math.min(error.retryAt - now(), MAX_429_WAIT_MS))
          await sleep(delay)
          continue
        }
        error.attempts = attempts
        throw error
      }
    }
  }

  async function deliver(guildId, userId) {
    if (closed) return
    const botId = await getSelfId()
    if (closed) return
    if ((botId && userId === botId) || (await isBotUser(guildId, userId))) {
      return finishRow(guildId, userId, 'skipped', 0, '跳过机器人账号')
    }
    if (closed) return
    const k = kookSettings(db.load('settings'))
    const content = welcomeCard({ content: k.welcomeContent, image: k.welcomeImage })
    if (!content) return finishRow(guildId, userId, 'skipped', 0, '欢迎内容为空')

    try {
      const res = await sendWithRateLimit('/direct-message/create', { type: 10, target_id: userId, content })
      if (res.cancelled) return
      finishRow(guildId, userId, 'sent', res.attempts, null, now())
    } catch (error) {
      const attempts = error.attempts || 1
      state.lastError = error.message
      const status = isBlockedError(error) ? 'blocked' : 'failed'
      finishRow(guildId, userId, status, attempts, error.message)
      log.warn('KOOK 新人欢迎私信发送失败', status, error.message)
    }
    // 私信拒收或失败时照样在频道欢迎；频道失败不影响私信记录。
    await welcomeInChannel(userId)
  }

  async function welcomeInChannel(userId) {
    if (closed) return
    const k = kookSettings(db.load('settings'))
    if (!k.welcomeChannelEnabled || !k.welcomeChannelId) return
    const greeting = pickGreeting(k.welcomeChannelLines)
    const content = welcomeChannelCard({ content: k.welcomeContent, image: k.welcomeImage, userId, greeting })
    if (!content) return
    try {
      const res = await sendWithRateLimit('/message/create', { type: 10, target_id: k.welcomeChannelId, content })
      if (res.cancelled) return
      state.channelLastError = ''
      state.channelLastSentAt = now()
    } catch (error) {
      state.channelLastError = error.message
      log.warn('KOOK 新人频道欢迎发送失败', error.message)
    }
  }

  async function onJoin(event) {
    if (closed) return
    const eventId = String(event?.msg_id ?? '')
    const guildId = String(event?.target_id ?? '')
    const body = event?.extra?.body || {}
    const userId = String(body.user_id ?? '')
    const joinedAt = Number(body.joined_at)
    if (!/^[\w-]{1,64}$/.test(eventId) || !/^\d{1,20}$/.test(guildId) || !/^\d{1,20}$/.test(userId)) return

    const k = kookSettings(db.load('settings'))
    if (!k.welcomeEnabled) return
    // 必须明确匹配配置的欢迎服务器，不自动沿用成员同步的 guildId，避免本机误对正式服发私信。
    if (!k.welcomeGuildId || guildId !== k.welcomeGuildId) return
    if (Number.isFinite(joinedAt) && joinedAt > 0 && now() - joinedAt > STALE_MS) {
      log.warn('忽略过期的 KOOK 新人进服事件（请检查本机时钟同步）', JSON.stringify({ guildId, userId, joinedAt, now: now() }))
      return
    }

    // 同一服务器同一用户只占用一次发送名额，重启后或退服重进都不重复发送。
    const claimed = db.transaction(() => sql.prepare(
      "INSERT OR IGNORE INTO kook_welcomes(guild_id,user_id,event_id,status,created_at) VALUES(?,?,?,'pending',?)",
    ).run(guildId, userId, eventId, now()).changes === 1)
    if (!claimed) return

    queue = queue.then(() => deliver(guildId, userId)).catch((error) => {
      log.error('KOOK 欢迎队列异常', error.message)
    })
    await queue
  }

  // 测试不写去重记录。频道测试按已保存的欢迎频道发，@ 的是填写的测试用户。
  async function sendTest(userId, { channel = false } = {}) {
    const at = now()
    try {
      const k = kookSettings(db.load('settings'))
      if (channel) {
        if (!k.welcomeChannelId) throw new Error('请先选择并保存欢迎频道')
        const content = welcomeChannelCard({ content: k.welcomeContent, image: k.welcomeImage, userId, greeting: pickGreeting(k.welcomeChannelLines) })
        if (!content) throw new Error('请先填写欢迎文案或配图链接')
        await call('/message/create', { type: 10, target_id: k.welcomeChannelId, content })
        state.lastTest = { at, ok: true, message: '已在欢迎频道发送测试消息' }
        return
      }
      const content = welcomeCard({ content: k.welcomeContent, image: k.welcomeImage })
      if (!content) throw new Error('请先填写欢迎文案或配图链接')
      await call('/direct-message/create', { type: 10, target_id: userId, content })
      state.lastTest = { at, ok: true, message: '已发送测试私信' }
    } catch (error) {
      state.lastTest = { at, ok: false, message: error.message }
    }
  }

  function status() {
    const k = kookSettings(db.load('settings'))
    const counts = sql.prepare("SELECT sum(status='pending') AS pending, sum(status='sent') AS sent, sum(status='blocked') AS blocked, sum(status='failed') AS failed FROM kook_welcomes").get()
    const last = sql.prepare("SELECT last_error FROM kook_welcomes WHERE status IN ('blocked','failed') AND last_error IS NOT NULL ORDER BY created_at DESC LIMIT 1").get()
    return {
      enabled: k.welcomeEnabled,
      pending: Number(counts?.pending || 0),
      sent: Number(counts?.sent || 0),
      blocked: Number(counts?.blocked || 0),
      failed: Number(counts?.failed || 0),
      lastError: state.lastError || last?.last_error || '',
      lastTest: state.lastTest,
      channelEnabled: !!(k.welcomeChannelEnabled && k.welcomeChannelId),
      channelLastError: state.channelLastError,
      channelLastSentAt: state.channelLastSentAt,
    }
  }

  function close() {
    closed = true
    for (const handle of pendingTimers) clearTimeout(handle)
    pendingTimers.clear()
  }

  return { onJoin, sendTest, status, close }
}
