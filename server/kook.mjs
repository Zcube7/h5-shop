// KOOK 派单机器人：订单变化时与业务同一事务写入待发队列，提交后发送或更新卡片，并接收卡片按钮点击。
// 机器人令牌只从环境变量或数据目录下的 kook.token 读取，不写入数据库、设置、备份或日志。
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { kookSettings } from '../src/mock/seed.js'
import { fail } from '../src/mock/util.js'
import { createClickHandler } from './kook-actions.mjs'
import { refOf, renderCard, testCard } from './kook-cards.mjs'
import { createGateway, KOOK_API } from './kook-gateway.mjs'

const POLL_MS = 5000
const BATCH = 20
const BACKOFF = [10e3, 60e3, 5 * 60e3, 30 * 60e3, 30 * 60e3]
export const MAX_ATTEMPTS = BACKOFF.length + 1

export class KookError extends Error {
  constructor(message, { retryAt, auth } = {}) {
    super(message)
    this.retryAt = retryAt
    this.auth = !!auth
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

export function kookClient({ token, fetch, now = Date.now }) {
  return async function call(path, body) {
    let res
    try {
      res = await fetch(KOOK_API + path, {
        method: 'POST',
        headers: { Authorization: 'Bot ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(15000),
      })
    } catch (error) {
      throw new KookError('无法连接 KOOK：' + (error.cause?.code || error.name))
    }
    if (res.status === 429) {
      const reset = Number(res.headers.get('x-rate-limit-reset'))
      throw new KookError('KOOK 限流', { retryAt: now() + (Number.isFinite(reset) && reset > 0 ? reset * 1000 : 60e3) })
    }
    const json = await res.json().catch(() => null)
    if (res.status === 401 || res.status === 403 || [401, 403, 40100, 40101, 40102, 40103, 40300].includes(json?.code)) {
      throw new KookError('令牌无效或机器人没有频道权限：' + (json?.message || res.status), { auth: true })
    }
    if (!res.ok || !json || json.code !== 0) throw new KookError('KOOK 返回错误：' + (json?.message || res.status))
    return json.data
  }
}

export function createKookBot({
  db, api, root = db.root, publicOrigin = () => null, env = process.env,
  fetch = globalThis.fetch, WebSocket = globalThis.WebSocket, now = Date.now, log = console, timers = globalThis,
}) {
  const { sql } = db
  const { token, error: tokenError } = readToken(root, env)
  const state = { gateway: token ? 'connecting' : 'off', paused: '', lastError: '', lastTest: null }
  const testCards = new Map()
  let draining = false, again = false, closed = false, poll = null, gateway = null

  const settings = () => kookSettings(db.load('settings'))
  const loadOrder = (id) => db.load('orders').find((o) => o.id === id)
  const staffById = () => new Map(db.load('staff').map((s) => [s.id, s]))
  const env_ = () => ({ staffById: staffById(), origin: publicOrigin() || null, kook: settings() })
  const call = token ? kookClient({ token, fetch, now }) : null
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
        if (rows.length === BATCH) again = true
      } while (again && !closed)
    } catch (error) {
      log.error('KOOK 消息发送异常', error.message)
    } finally {
      draining = false
    }
  }

  async function reply(channel, userId, content) {
    try {
      // 纯文字临时消息，只有点击人能看到，不解析任何 KMarkdown。
      await call('/message/create', { type: 1, target_id: channel, temp_target_id: userId, content: String(content) })
    } catch (error) {
      log.warn('KOOK 回复点击人失败', error.message)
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
    kick() { if (call && !closed) setImmediate(drain) },
    status() {
      const k = settings()
      const count = (status) => sql.prepare('SELECT count(*) AS n FROM kook_outbox WHERE status=?').get(status).n
      const last = sql.prepare("SELECT last_error FROM kook_outbox WHERE last_error IS NOT NULL ORDER BY id DESC LIMIT 1").get()
      return {
        available: true, tokenConfigured: !!token, tokenError: tokenError || '', enabled: k.enabled,
        gateway: state.gateway, paused: state.paused, queued: count('queued'), failed: count('failed'),
        lastError: state.lastError || last?.last_error || '', lastTest: state.lastTest,
      }
    },
    // 只能在请求事务内调用：把失败的消息放回队列，并解除暂停。
    retry() {
      state.paused = ''
      return sql.prepare("UPDATE kook_outbox SET status='queued',attempts=0,next_at=? WHERE status IN ('queued','failed')").run(now()).changes
    },
    test() {
      if (!call) fail(409, tokenError || '服务端还没有配置 KOOK 机器人令牌')
      setImmediate(() => test().catch((error) => log.error('KOOK 测试失败', error.message)))
    },
    close() {
      closed = true
      timers.clearInterval(poll)
      gateway?.close()
      db.setOrderHook(null)
    },
  }

  if (tokenError) log.warn(tokenError)
  if (call) {
    db.setOrderHook(enqueue)
    poll = timers.setInterval(drain, POLL_MS)
    poll.unref?.()
    const onClick = createClickHandler({ db, api, reply, testCards, now, log })
    gateway = createGateway({ token, fetch, WebSocket, onClick, onStatus: (s) => { state.gateway = s }, log, timers, debug: env.SHOP_KOOK_DEBUG === '1' })
    bot.kick()
  }
  return bot
}

/** 管理员接口。没有配置令牌时也能查看状态，便于排查。 */
export function kookRoutes(db) {
  const bot = () => db.kook || fail(404, '接口不存在')
  return {
    'GET /admin/kook/status': () => bot().status(),
    'POST /admin/kook/test': () => { bot().test(); return true },
    'POST /admin/kook/retry': () => ({ count: bot().retry() }),
  }
}
