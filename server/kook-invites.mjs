// KOOK 推广渠道：给每个推广来源一条专属邀请链接，统计每个来源带来的人进服、留存、离开和活跃，
// 再按「进服时间（秒）+ # 后的编号」对上服务器成员，关联 KOOK 顾客名册和订单，算出每个来源带来的消费。
//
// KOOK 的被邀请用户接口只给打码昵称（如 **D#0001），不给用户 ID；对不上的人不计入顾客和消费。
// 另外把服务器里全部邀请链接按创建人汇总成「成员邀请排行」，看哪些老顾客、员工拉来的人多。
import { channelCustomers, channelSales, resolveOrderSources } from './kook-attribution.mjs'
import { kookSettings } from '../src/mock/seed.js'
import { fail } from '../src/mock/util.js'
import { dayOf, resolveGuildId } from './kook-stats.mjs'

const DAY = 86400e3
export const INVITE_DURATIONS = [0, 1800, 3600, 21600, 43200, 86400, 604800] // 0 = 永久
export const INVITE_TIMES = [-1, 1, 5, 10, 25, 50, 100] // -1 = 不限次数
export const INVITE_SYNC_INTERVAL = 60 * 60e3
const PAGE = 50 // KOOK 邀请接口每页最多 50
const MAX_INVITEE_PAGES = 40 // 每条链接最多看 2000 人
const MAX_LIST_PAGES = 30 // 服务器邀请链接最多看 1500 条
const DISCOVER_TTL = 10 * 60e3
const MANUAL_GAP = 60e3
const LABEL_MAX = 20
const NOTE_MAX = 60

const text = (v) => String(v ?? '').trim()
const tagOf = (showName) => {
  const m = /#(\d{1,8})$/.exec(String(showName || ''))
  return m ? m[1] : ''
}
const sec = (ms) => Math.floor(Number(ms) / 1000)
/** 邀请链接 https://kook.top/AbCd → AbCd */
export function codeOf(url) {
  try {
    const code = new URL(String(url)).pathname.replace(/^\/+|\/+$/g, '')
    return /^[\w-]{2,32}$/.test(code) ? code : ''
  } catch {
    return ''
  }
}

export function createKookInvites({ db, call, membersOf = () => null, now = Date.now, log = console, timers = globalThis, intervalMs = INVITE_SYNC_INTERVAL, firstDelayMs = 2 * 60e3 }) {
  const { sql } = db
  const state = { lastSyncAt: 0, lastError: '' }
  let running = null
  let discovered = null // { at, guildId, items, ranking }
  let discovering = null
  let timer = null
  let closed = false

  const rows = () => sql.prepare('SELECT * FROM kook_invites ORDER BY status, added_at DESC').all()
  const rowOf = (code) => sql.prepare('SELECT * FROM kook_invites WHERE url_code=?').get(code)
  const guildId = () => resolveGuildId(call, kookSettings(db.load('settings')))

  function checkLabel(label, exceptCode = '') {
    const v = text(label)
    if (!v) fail(400, '请填写推广来源名称，例如「抖音账号 A」')
    if ([...v].length > LABEL_MAX) fail(400, `来源名称最多 ${LABEL_MAX} 个字`)
    if (sql.prepare("SELECT 1 FROM kook_invites WHERE label=? AND status='active' AND url_code<>?").get(v, exceptCode)) fail(409, `已经有叫「${v}」的推广渠道了`)
    return v
  }
  function checkNote(note) {
    const v = text(note)
    if ([...v].length > NOTE_MAX) fail(400, `备注最多 ${NOTE_MAX} 个字`)
    return v
  }

  /** 只匹配同服、同编号、进服时间相差至多一秒且唯一的人。不依赖昵称。 */
  function matcher() {
    const latest = membersOf()
    if (!latest?.byId?.size) return null
    const index = new Map()
    for (const m of latest.byId.values()) {
      if (m.bot || !m.joined_at || !/^\d{1,20}$/.test(m.id)) continue
      const key = `${sec(m.joined_at)}#${m.identify_num}`
      if (!index.has(key)) index.set(key, [])
      index.get(key).push(m)
    }
    return (gid, joinedAt, tag) => {
      if (!tag || latest.guildId !== gid) return
      const s = sec(joinedAt)
      const found = [s - 1, s, s + 1].flatMap(t => index.get(`${t}#${tag}`) || [])
        .filter(m => Math.abs(m.joined_at - joinedAt) <= 1000)
      if (found.length) return found.length === 1 ? String(found[0].id) : null
    }
  }

  /** 统计一条链接：翻完被邀请用户，记下进服、留存、离开、近 7/30 天进服、7 天活跃，并尽量对上成员。 */
  async function syncOne(row, match) {
    const items = []
    let head = null
    for (let page = 1; page <= MAX_INVITEE_PAGES; page++) {
      const data = await call.get('/invite/invitees', { id: row.url_code, guild_id: row.guild_id, page, page_size: PAGE })
      if (closed) return
      if (page === 1) head = data
      items.push(...(data?.items || []))
      if (page >= (Number(data?.meta?.page_total) || 0)) break
    }
    const at = now()
    const joined = (days) => items.filter((i) => at - Number(i.joined_time) < days * DAY).length
    const kept = items.filter((i) => Number(i.status) === 0)
    const stats = {
      total: Number(head?.count) || items.length,
      kept: Number(head?.keep_count) || kept.length,
      lost: Number(head?.loss_count) || items.length - kept.length,
      joined7: joined(7),
      joined30: joined(30),
      active7: kept.filter((i) => at - Number(i.active_time) < 7 * DAY).length,
    }
    const seen = new Set(), duplicate = new Set()
    for (const i of items) {
      const key = `${sec(i.joined_time)}#${tagOf(i.show_name)}`
      if (seen.has(key)) duplicate.add(key)
      seen.add(key)
    }
    db.transaction(() => {
      const upsert = sql.prepare(`INSERT INTO kook_invite_members(url_code,joined_at,tag,user_id,left_guild,active_at,verified) VALUES(?,?,?,?,?,?,?)
        ON CONFLICT(url_code,joined_at,tag) DO UPDATE SET
          user_id=coalesce(user_id,excluded.user_id),
          verified=CASE WHEN ? OR user_id<>excluded.user_id THEN 0 ELSE max(verified,excluded.verified) END,
          left_guild=max(left_guild,excluded.left_guild),active_at=excluded.active_at`)
      for (const i of items) {
        const joinedAt = Number(i.joined_time)
        if (!Number.isFinite(joinedAt) || joinedAt <= 0) continue
        const tag = tagOf(i.show_name)
        const left = Number(i.status) === 0 ? 0 : 1
        const id = duplicate.has(`${sec(joinedAt)}#${tag}`) ? null : left ? undefined : match?.(row.guild_id, joinedAt, tag)
        // null 明确有歧义，undefined 表示仅缺本次名单或已离开，后者需保留曾经确认的历史身份。
        upsert.run(row.url_code, joinedAt, tag, id ?? null, left, Number(i.active_time) || null, Number(!!id), Number(id === null))
      }
      sql.prepare(`UPDATE kook_invites SET total=?,kept=?,lost=?,joined7=?,joined30=?,active7=?,synced_at=?,sync_error=NULL WHERE url_code=?`)
        .run(stats.total, stats.kept, stats.lost, stats.joined7, stats.joined30, stats.active7, at, row.url_code)
      sql.prepare('INSERT OR REPLACE INTO kook_invite_daily(url_code,day,total,kept,lost) VALUES(?,?,?,?,?)').run(row.url_code, dayOf(at), stats.total, stats.kept, stats.lost)
    })
  }

  /** 统计全部在用的链接（停用 30 天内的也继续看，方便对比）。一条失败不影响其他条。 */
  function syncAll() {
    if (running) return running
    running = (async () => {
      const match = matcher()
      const list = rows().filter((r) => r.status === 'active' || now() - (r.stopped_at || 0) < 30 * DAY)
      let failed = ''
      for (const r of list) {
        if (closed) return
        try {
          await syncOne(r, match)
        } catch (error) {
          if (closed) return
          failed = error.message
          sql.prepare('UPDATE kook_invites SET sync_error=? WHERE url_code=?').run(error.message.slice(0, 160), r.url_code)
        }
      }
      if (closed) return
      // 一批地址全部读完再补单，避免两个来源指向同一人时按采集顺序抢占。
      db.transaction(() => resolveOrderSources(sql))
      state.lastSyncAt = now()
      if (failed && state.lastError !== failed) log.warn('KOOK 推广渠道统计失败', failed)
      state.lastError = failed
    })().finally(() => { running = null })
    return running
  }

  /** 读服务器里全部邀请链接：没导入的列出来供导入，并按创建人汇总成邀请排行。10 分钟内复用。 */
  async function discover({ force = false } = {}) {
    if (!force && discovered && now() - discovered.at < DISCOVER_TTL) return discovered
    if (discovering) return discovering
    discovering = (async () => {
      const gid = await guildId()
      const all = []
      for (let page = 1; page <= MAX_LIST_PAGES; page++) {
        const data = await call.get('/invite/list', { guild_id: gid, page, page_size: PAGE })
        all.push(...(data?.items || []))
        if (page >= (Number(data?.meta?.page_total) || 0)) break
      }
      const latest = membersOf()
      const names = latest?.guildId === gid ? latest.byId : new Map()
      const staffByKook = new Map(db.load('staff').filter((s) => s.kookId).map((s) => [String(s.kookId), s]))
      const customerByKook = new Map(db.load('customers').filter((c) => c.kookId).map((c) => [String(c.kookId), c]))
      const who = (u) => {
        const id = String(u?.id || '')
        const m = names.get(id)
        const st = staffByKook.get(id)
        const c = customerByKook.get(id)
        return {
          id, name: String(m?.nickname || u?.username || id), tag: u?.identify_num ? `${u.username}#${u.identify_num}` : '',
          kind: st ? 'staff' : c ? 'customer' : 'member', staffName: st?.name || '', customerName: c?.kookName || '',
        }
      }
      const items = all.map((i) => ({
        urlCode: String(i.url_code), url: String(i.url), channelId: String(i.channel_id || ''), channelName: String(i.channel_name || ''),
        creator: who(i.user), invitees: Number(i.invitees_count) || 0, createdAt: Number(i.created_at) || null,
        expireAt: Number(i.expire_time) > 0 ? Number(i.expire_time) * (Number(i.expire_time) < 1e12 ? 1000 : 1) : null,
        remaining: Number.isFinite(Number(i.remaining_times)) ? Number(i.remaining_times) : null,
      }))
      const byCreator = new Map()
      for (const i of items) {
        const k = i.creator.id
        if (!byCreator.has(k)) byCreator.set(k, { ...i.creator, links: 0, invitees: 0 })
        const e = byCreator.get(k)
        e.links += 1
        e.invitees += i.invitees
      }
      const ranking = [...byCreator.values()].filter((e) => e.invitees > 0).sort((a, b) => b.invitees - a.invitees).slice(0, 30)
      discovered = { at: now(), guildId: gid, items, ranking, total: all.length }
      return discovered
    })().finally(() => { discovering = null })
    return discovering
  }

  /** 后台新建一条推广链接。channelId 为空时进服后落在服务器默认频道。 */
  async function create({ label, note, channelId = '', duration = 0, times = -1, by = null }) {
    const name = checkLabel(label)
    const memo = checkNote(note)
    if (!INVITE_DURATIONS.includes(Number(duration))) fail(400, '有效期不在可选范围内')
    if (!INVITE_TIMES.includes(Number(times))) fail(400, '使用次数不在可选范围内')
    if (channelId && !/^\d{1,20}$/.test(channelId)) fail(400, '频道 ID 应为 1 ~ 20 位数字')
    const gid = await guildId()
    const body = channelId ? { channel_id: channelId, duration: Number(duration), setting_times: Number(times) } : { guild_id: gid, duration: Number(duration), setting_times: Number(times) }
    const data = await call('/invite/create', body)
    const url = String(data?.url || '')
    const code = codeOf(url)
    if (!code) fail(502, 'KOOK 没有返回邀请链接')
    let channelName = '', targetGuild = gid
    if (channelId) {
      try {
        const channel = await call.get('/channel/view', { target_id: channelId })
        channelName = String(channel?.name || '')
        if (channel?.guild_id) targetGuild = String(channel.guild_id)
      } catch { /* 频道信息读不到时沿用创建时的服务器 */ }
    }
    const at = now()
    db.transaction(() => {
      sql.prepare(`INSERT INTO kook_invites(url_code,guild_id,channel_id,channel_name,url,label,note,origin,creator,expire_at,max_uses,created_at,added_by,added_at)
        VALUES(?,?,?,?,?,?,?,'created','',?,?,?,?,?)`)
        .run(code, targetGuild, channelId, channelName, url, name, memo, Number(duration) ? at + Number(duration) * 1000 : null, Number(times) > 0 ? Number(times) : null, at, by, at)
    })
    discovered = null
    return view(rowOf(code))
  }

  /** 把服务器里已有的链接（例如某位老顾客、主播自己建的）加进来统计。 */
  async function importLink({ urlCode, label, note, by = null }) {
    const code = text(urlCode)
    if (rowOf(code)) fail(409, '这条链接已经在推广渠道里了')
    const name = checkLabel(label)
    const memo = checkNote(note)
    const found = (await discover()).items.find((i) => i.urlCode === code)
    if (!found) fail(404, '服务器里没有这条邀请链接，请刷新列表后再试')
    const at = now()
    db.transaction(() => {
      sql.prepare(`INSERT INTO kook_invites(url_code,guild_id,channel_id,channel_name,url,label,note,origin,creator,expire_at,max_uses,created_at,added_by,added_at)
        VALUES(?,?,?,?,?,?,?,'imported',?,?,NULL,?,?,?)`)
        .run(code, discovered.guildId, found.channelId, found.channelName, found.url, name, memo, found.creator.name, found.expireAt, found.createdAt || at, by, at)
    })
    try {
      await syncOne(rowOf(code), matcher())
      if (!closed) db.transaction(() => resolveOrderSources(sql))
    } catch (error) {
      if (!closed) sql.prepare('UPDATE kook_invites SET sync_error=? WHERE url_code=?').run(error.message.slice(0, 160), code)
    }
    return view(rowOf(code))
  }

  function update({ urlCode, label, note }) {
    const row = rowOf(text(urlCode)) || fail(404, '推广渠道不存在')
    const name = checkLabel(label, row.url_code)
    const memo = checkNote(note)
    sql.prepare('UPDATE kook_invites SET label=?,note=? WHERE url_code=?').run(name, memo, row.url_code)
    return view(rowOf(row.url_code))
  }

  /** 只删除后台新建的链接。两种链接在停用后 30 天内都继续尝试采集。 */
  async function stop({ urlCode }) {
    const row = rowOf(text(urlCode)) || fail(404, '推广渠道不存在')
    if (row.status === 'stopped') return view(row)
    if (row.origin === 'created') await call('/invite/delete', { url_code: row.url_code, guild_id: row.guild_id })
    sql.prepare("UPDATE kook_invites SET status='stopped',stopped_at=? WHERE url_code=?").run(now(), row.url_code)
    discovered = null
    return view(rowOf(row.url_code))
  }

  function view(r) {
    return {
      urlCode: r.url_code, url: r.url, label: r.label, note: r.note, origin: r.origin, creator: r.creator,
      channelId: r.channel_id, channelName: r.channel_name, expireAt: r.expire_at, maxUses: r.max_uses,
      createdAt: r.created_at, addedAt: r.added_at, status: r.status, stoppedAt: r.stopped_at,
      expired: !!(r.expire_at && r.expire_at < now()), syncedAt: r.synced_at, syncError: r.sync_error || '',
      total: r.total, kept: r.kept, lost: r.lost, joined7: r.joined7, joined30: r.joined30, active7: r.active7,
    }
  }

  /** 获客与回流是人员统计，订单和金额只看每单在创建时的归属。 */
  function list() {
    const people = channelCustomers(sql)
    const sales = channelSales(sql)
    const links = rows().map((r) => {
      const c = people.get(r.url_code)
      const s = sales.get(r.url_code)
      return {
        ...view(r), matched: c?.matched || 0, roster: c?.roster || 0,
        firstCustomers: c?.firstCustomers || 0, returningCustomers: c?.returningCustomers || 0,
        buyers: s?.buyers.size || 0, orders: s?.orders || 0, spent: s?.spent || 0,
      }
    })
    return {
      links, lastSyncAt: state.lastSyncAt, lastError: state.lastError, syncing: !!running, intervalMs,
      membersAt: membersOf()?.at || 0,
    }
  }

  async function refresh() {
    if (!running && now() - state.lastSyncAt >= MANUAL_GAP) syncAll()
    if (running) await running
  }

  function start() {
    const loop = () => {
      if (closed) return
      syncAll().catch(error => {
        if (!closed) {
          state.lastError = error.message
          log.warn('KOOK 推广渠道统计失败', error.message)
        }
      }).finally(() => {
        if (closed) return
        timer = timers.setTimeout(loop, intervalMs)
        timer?.unref?.()
      })
    }
    timer = timers.setTimeout(loop, firstDelayMs)
    timer?.unref?.()
  }

  function close() {
    closed = true
    if (timer) timers.clearTimeout(timer)
  }

  return { list, create, importLink, update, stop, discover, syncAll, syncOne, refresh, start, close, state }
}
