// KOOK 服务器看板：定时拉一次成员名单（每页 100 人，约 1 秒），记下人数、在线人数、新进、退出、日活和回流。
// 看板统计只存用户 ID 和时间。已绑定人员另存一份展示资料，名单中的其他成员不保存昵称、头像。
//
// 口径（按北京时间算天）：
// - 新进：网关的进服事件；机器人离线期间进来的人，下次拉名单时按入服时间补记。首次启用时补记近 30 天入服、仍在服务器的人。
// - 退出：网关的退服事件；漏掉的在下次拉名单时发现不在了再补记（名单不完整或一次少太多人时不补，避免误判）。
// - 日活：KOOK 成员资料里的最近活跃时间落在当天的人。启用前的日子没有数据。
// - 回流：退出后又重新加入，或 7 天以上没活跃后又活跃。
// - 在线：KOOK 给出的在线人数，每次采集记一个点。
import { fetchGuildMembers } from './kook-channels.mjs'
import { fillMissingProfiles, setProfilePresence, sourceOf, writeKookProfiles } from './kook-profiles.mjs'
import { kookSettings } from '../src/mock/seed.js'

const DAY = 86400e3
const BEIJING = 8 * 3600e3
const IDLE_RETURN = 7 * DAY
const BACKFILL_JOINS = 30 * DAY
const KEEP = { samples: 180 * DAY, active: 180 * DAY, events: 400 * DAY }
export const STATS_INTERVAL = 10 * 60e3
const MANUAL_GAP = 60e3

/** 北京时间的日期 YYYY-MM-DD */
export const dayOf = (ms) => new Date(ms + BEIJING).toISOString().slice(0, 10)
const dayStart = (day) => Date.parse(day + 'T00:00:00+08:00')
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Number(v) : null)

/** 有明确来源时，写入成员资料前必须核实服务器，不能因网络错误改用别的服。 */
export async function resolveGuildId(call, settings, { strict = false } = {}) {
  const guilds = ((await call.get('/guild/list', { page_size: 50 }))?.items || []).map((g) => String(g.id))
  if (settings.guildId && guilds.includes(settings.guildId)) return settings.guildId
  if (strict && settings.guildId) throw new Error('配置的 KOOK 服务器不可用，请核对机器人所在服务器')
  const channel = settings.boosterChannelId || settings.csChannelId
  if (channel) {
    try {
      const id = String((await call.get('/channel/view', { target_id: channel }))?.guild_id || '')
      if (guilds.includes(id)) return id
    } catch (error) {
      if (strict) throw error
    }
    if (strict) throw new Error('无法确认 KOOK 派单频道所在的服务器，请核对频道设置')
  }
  if (!guilds[0]) throw new Error('机器人还没有加入任何 KOOK 服务器')
  return guilds[0]
}

/**
 * share(guildId, fresh)：把拉到的名单交给频道人员管理的缓存。
 * intervalMs / firstDelayMs 只给测试覆盖。
 */
export function createKookStats({ db, call, share, now = Date.now, log = console, timers = globalThis, intervalMs = STATS_INTERVAL, firstDelayMs = 30e3 }) {
  const { sql } = db
  const state = { guildId: '', guildName: '', lastSyncAt: 0, lastError: '', lastDurationMs: 0 }
  let latest = null // { guildId, byId: Map, at, source }
  let pendingExits = null
  let lookupPause = null
  let running = null
  let cleanedDay = ''
  let timer = null
  let closed = false

  const q = {
    event: sql.prepare('INSERT INTO kook_member_events(guild_id,user_id,type,source,note,at,day) VALUES(?,?,?,?,?,?,?)'),
    has: sql.prepare('SELECT 1 FROM kook_member_events WHERE guild_id=? AND user_id=? AND type=? AND at>=? LIMIT 1'),
    lastVisit: sql.prepare("SELECT type,at FROM kook_member_events WHERE guild_id=? AND user_id=? AND type IN ('join','exit') ORDER BY at DESC,id DESC LIMIT 1"),
    sampled: sql.prepare('SELECT 1 FROM kook_guild_samples WHERE guild_id=? LIMIT 1'),
    leave: sql.prepare(`UPDATE kook_invite_members SET left_guild=1 WHERE user_id=? AND joined_at<=? AND left_guild=0
      AND url_code IN (SELECT url_code FROM kook_invites WHERE guild_id=?)`),
    activity: sql.prepare('SELECT user_id,joined_at,active_at,seen_at FROM kook_member_activity WHERE guild_id=?'),
    upsert: sql.prepare(`INSERT INTO kook_member_activity(guild_id,user_id,joined_at,active_at,seen_at) VALUES(?,?,?,?,?)
      ON CONFLICT(guild_id,user_id) DO UPDATE SET joined_at=coalesce(excluded.joined_at,joined_at),
        active_at=max(coalesce(excluded.active_at,0),coalesce(active_at,0)),seen_at=excluded.seen_at`),
    drop: sql.prepare('DELETE FROM kook_member_activity WHERE guild_id=? AND user_id=?'),
    active: sql.prepare('INSERT OR IGNORE INTO kook_daily_active(guild_id,day,user_id) VALUES(?,?,?)'),
    sample: sql.prepare('INSERT OR REPLACE INTO kook_guild_samples(guild_id,at,members,online,online_members) VALUES(?,?,?,?,?)'),
  }
  const addEvent = (guildId, userId, type, source, at, note = '') => q.event.run(guildId, userId, type, source, note, at, dayOf(at))
  const hasEvent = (guildId, userId, type, since) => !!q.has.get(guildId, userId, type, since)

  /** 把一次拉到的名单写进统计。整次在一个事务里，失败就整次不算。 */
  function record(guildId, members, counts, at, started = at, guildRoles = []) {
    let pending = null
    db.transaction(() => {
      const known = new Map(q.activity.all(guildId).map((r) => [r.user_id, r]))
      const baseline = !q.sampled.get(guildId)
      const today = dayOf(at)
      const humans = members.filter((m) => !m.bot)
      const accepted = []
      const onlineMembers = humans.filter((m) => m.online).length
      q.sample.run(guildId, at, counts.members || members.length, counts.online || onlineMembers, onlineMembers)
      for (const m of humans) {
        const id = String(m.id)
        const joined = num(m.joined_at)
        const active = num(m.active_time)
        const prev = known.get(id)
        known.delete(id)
        if (prev?.seen_at > started || (joined && prev?.joined_at > joined + 1000)) continue
        if (prev?.joined_at && joined > prev.joined_at + 1000) {
          // 两次采集之间退服又重进，原邀请已失效。等新来源确认后再给新单归属。
          q.leave.run(id, joined - 1001, guildId)
          addEvent(guildId, id, 'join', 'list', joined)
          addEvent(guildId, id, 'return', 'list', joined, 'rejoin')
        } else if (!prev) {
          const visit = q.lastVisit.get(guildId, id)
          const joinedAt = Math.min(joined || at, at)
          // 名单在网关退服前开始拉取，迟到的旧成员信息不能抵消退服。
          if (visit?.type === 'exit' && (!joined || joinedAt <= visit.at)) continue
          if (baseline) {
            if (joined && at - joined < BACKFILL_JOINS) addEvent(guildId, id, 'join', 'list', joined)
          } else {
            if (visit?.type === 'exit') addEvent(guildId, id, 'return', 'list', joinedAt, 'rejoin')
            if (visit?.type !== 'join' || joinedAt > visit.at + 1000) addEvent(guildId, id, 'join', 'list', joinedAt)
          }
        }
        if (active && (!prev?.active_at || active > prev.active_at)) {
          if (prev?.active_at && active - prev.active_at >= IDLE_RETURN) addEvent(guildId, id, 'return', 'list', active, 'idle')
          // 首次启用只算今天活跃的人；之后只补最近 2 天的活跃，很久以前的最后活跃时间不算进历史日活。
          const day = dayOf(active)
          if (baseline ? day === today : at - active < 2 * DAY) q.active.run(guildId, day, id)
        }
        q.upsert.run(guildId, id, joined, active, at)
        accepted.push(m)
      }
      // 突然少了很多人时，要求连续两份人数可核对的完整名单都缺席，中途进服则重新判断。
      const complete = humans.length > 0 && counts.incomplete !== true && (!counts.members || members.length >= counts.members)
      if (!baseline && complete) {
        const largeDrop = known.size > Math.max(5, humans.length * 0.05)
        if (largeDrop && counts.members === members.length) pending = { guildId, at, missing: new Map() }
        for (const [id, row] of known) {
          if (row.seen_at > started) continue
          if (largeDrop) {
            if (!pending) continue
            if (pendingExits?.guildId !== guildId || pendingExits.at >= at || pendingExits.missing.get(id) !== row.seen_at) {
              pending.missing.set(id, row.seen_at)
              continue
            }
          }
          if (!hasEvent(guildId, id, 'exit', row.seen_at)) addEvent(guildId, id, 'exit', 'list', at)
          q.leave.run(id, at, guildId)
          q.drop.run(guildId, id)
        }
      }
      writeKookProfiles(sql, { guildId, accepted, guildRoles, at, complete })
      if (cleanedDay !== today) {
        cleanedDay = today
        sql.prepare('DELETE FROM kook_guild_samples WHERE at<?').run(at - KEEP.samples)
        sql.prepare('DELETE FROM kook_daily_active WHERE day<?').run(dayOf(at - KEEP.active))
        sql.prepare('DELETE FROM kook_member_events WHERE at<?').run(at - KEEP.events)
      }
    })
    pendingExits = pending
  }

  /** 拉一次名单并记录。同时只跑一次，重复调用等同一次结果。 */
  function sync() {
    if (running) return running
    running = (async () => {
      const started = now()
      try {
        const configured = kookSettings(db.load('settings'))
        const stale = () => closed || sourceOf(configured) !== sourceOf(kookSettings(db.load('settings')))
        const guildId = await resolveGuildId(call, configured, { strict: true })
        if (stale()) return
        const fresh = await fetchGuildMembers(call, guildId)
        if (stale()) return
        if (fresh.guildView?.id && String(fresh.guildView.id) !== guildId) throw new Error('KOOK 返回的服务器不匹配')
        const at = now()
        record(guildId, fresh.rawMembers, fresh.counts, at, started, fresh.guildView?.roles)
        share?.(guildId, fresh, at)
        latest = { guildId, byId: new Map(fresh.rawMembers.map((m) => [String(m.id), m])), at, source: sourceOf(configured) }
        Object.assign(state, { guildId, guildName: String(fresh.guildView?.name || ''), lastSyncAt: at, lastError: '', lastDurationMs: at - started })
        if (lookupPause?.guildId !== guildId || (lookupPause.retryAt || 0) <= at) {
          const result = await fillMissingProfiles({ db, call, guildId, at, closed: stale })
          lookupPause = result ? { guildId, ...result } : null
        }
      } catch (error) {
        if (state.lastError !== error.message) log.warn('KOOK 看板采集失败', error.message)
        state.lastError = error.message
      } finally {
        running = null
      }
    })()
    return running
  }

  /** 网关进服事件：记新进；以前退出过的再记一次回流。 */
  function onJoin(event) {
    const guildId = String(event?.target_id ?? '')
    const body = event?.extra?.body || {}
    const userId = String(body.user_id ?? '')
    if (!/^\d{1,20}$/.test(guildId) || !/^\d{1,20}$/.test(userId)) return
    const at = Math.min(num(body.joined_at) || now(), now())
    db.transaction(() => {
      const latestVisit = q.lastVisit.get(guildId, userId)
      if (latestVisit?.at > at || (latestVisit?.type === 'join' && at - latestVisit.at <= 60e3)) return
      q.leave.run(userId, at - 1001, guildId)
      addEvent(guildId, userId, 'join', 'event', at)
      if (hasEvent(guildId, userId, 'exit', 0)) addEvent(guildId, userId, 'return', 'event', at, 'rejoin')
      q.upsert.run(guildId, userId, at, null, now())
      setProfilePresence(sql, guildId, userId, true, at)
    })
  }

  /** 网关退服事件：记退出，下次拉名单时不再当作在服务器里。 */
  function onExit(event) {
    const guildId = String(event?.target_id ?? '')
    const body = event?.extra?.body || {}
    const userId = String(body.user_id ?? '')
    if (!/^\d{1,20}$/.test(guildId) || !/^\d{1,20}$/.test(userId)) return
    const at = Math.min(num(body.exited_at) || now(), now())
    db.transaction(() => {
      const latestVisit = q.lastVisit.get(guildId, userId)
      if (latestVisit?.at > at || (latestVisit?.type === 'exit' && at - latestVisit.at <= 60e3)) return
      addEvent(guildId, userId, 'exit', 'event', at)
      q.leave.run(userId, at, guildId)
      q.drop.run(guildId, userId)
      setProfilePresence(sql, guildId, userId, false, at)
    })
  }

  /** 看板数据。days：最近多少天的日统计（含今天）。 */
  function dashboard({ days = 30 } = {}) {
    const settings = kookSettings(db.load('settings'))
    const current = latest?.source === sourceOf(settings)
    const guildId = settings.guildId || (current ? state.guildId : '')
    const head = { guildId, guildName: current ? state.guildName : '', lastSyncAt: current ? state.lastSyncAt : 0,
      profileWarning: lookupPause?.guildId === guildId ? lookupPause.warning : '',
      lastError: state.lastError, syncing: !!running, intervalMs }
    if (!guildId) return { ...head, ready: false }
    const at = now()
    const today = dayOf(at)
    const dayList = Array.from({ length: days }, (_, i) => dayOf(at - (days - 1 - i) * DAY))
    const from = dayList[0]
    const rows = new Map(dayList.map((d) => [d, { day: d, joins: 0, exits: 0, returns: 0, active: null, peakOnline: null, avgOnline: null, members: null }]))

    for (const r of sql.prepare('SELECT day,type,count(DISTINCT user_id) n FROM kook_member_events WHERE guild_id=? AND day>=? GROUP BY day,type').all(guildId, from)) {
      const row = rows.get(r.day)
      if (row) row[{ join: 'joins', exit: 'exits', return: 'returns' }[r.type]] = r.n
    }
    const tracking = sql.prepare('SELECT min(day) d FROM kook_daily_active WHERE guild_id=?').get(guildId)?.d || ''
    for (const r of sql.prepare('SELECT day,count(*) n FROM kook_daily_active WHERE guild_id=? AND day>=? GROUP BY day').all(guildId, from)) {
      if (rows.has(r.day)) rows.get(r.day).active = r.n
    }
    if (tracking) for (const row of rows.values()) if (row.day >= tracking && row.active == null) row.active = 0
    const samples = sql.prepare('SELECT at,members,online FROM kook_guild_samples WHERE guild_id=? AND at>=? ORDER BY at').all(guildId, dayStart(from))
    const byDay = new Map()
    for (const s of samples) {
      const d = dayOf(s.at)
      if (!byDay.has(d)) byDay.set(d, [])
      byDay.get(d).push(s)
    }
    for (const [d, list] of byDay) {
      const row = rows.get(d)
      if (!row) continue
      row.peakOnline = Math.max(...list.map((s) => s.online))
      row.avgOnline = Math.round(list.reduce((t, s) => t + s.online, 0) / list.length)
      row.members = list.at(-1).members
    }
    const series = [...rows.values()]
    const last = samples.at(-1) || sql.prepare('SELECT at,members,online FROM kook_guild_samples WHERE guild_id=? ORDER BY at DESC LIMIT 1').get(guildId) || null
    const weekAgo = sql.prepare('SELECT members FROM kook_guild_samples WHERE guild_id=? AND at<=? ORDER BY at DESC LIMIT 1').get(guildId, at - 7 * DAY)
    const yesterday = dayOf(at - DAY)
    const curve = (day) => (byDay.get(day) || []).map((s) => [s.at - dayStart(day), s.online])

    // 最近新进的人：昵称从内存里的最新名单取，顺带看欢迎私信发没发。
    const names = current ? latest.byId : new Map()
    // 命名缓存按周期采集，实时进退服已先更新活动表，不能凭昵称缺失判为离开。
    const present = new Set(q.activity.all(guildId).map(row => row.user_id))
    const inGuild = id => {
      if (present.has(id)) return true
      return names.size || q.lastVisit.get(guildId, id)?.type === 'exit' ? false : null
    }
    const welcome = sql.prepare('SELECT status FROM kook_welcomes WHERE guild_id=? AND user_id=?')
    const recentJoins = sql.prepare("SELECT user_id,at,source FROM kook_member_events WHERE guild_id=? AND type='join' ORDER BY at DESC LIMIT 20").all(guildId).map((e) => {
      const m = names.get(e.user_id)
      return {
        userId: e.user_id, at: e.at, source: e.source,
        nickname: m ? String(m.nickname || m.username || '') : '', inGuild: inGuild(e.user_id),
        welcome: welcome.get(guildId, e.user_id)?.status || '',
      }
    })

    // 绑定了 KOOK 的在职员工，此刻是否在线（以最近一次采集为准）。
    const profiles = db.kookProfiles()
    const staff = db.load('staff').filter((s) => s.status === 'active' && s.kookId).map((s) => {
      const m = names.get(String(s.kookId))
      const avatar = profiles.get(s.kookId)?.avatar
      return {
        id: s.id, name: s.name, role: s.role, rank: s.profile?.rank || '',
        ...(s.profile?.avatar && { avatar: s.profile.avatar }), ...(avatar && { kookAvatar: avatar }),
        inGuild: inGuild(String(s.kookId)), online: present.has(String(s.kookId)) && !!m?.online, activeAt: num(m?.active_time),
      }
    })

    return {
      ...head, ready: true, today, trackingSince: tracking, membersAt: current ? latest.at : 0,
      profileCoverage: {
        bound: sql.prepare('SELECT count(*) n FROM kook_profile_targets').get().n,
        avatars: [...profiles.values()].filter(p => p.avatar).length,
      },
      now: last ? { at: last.at, members: last.members, online: last.online } : null,
      membersWeekAgo: weekAgo?.members ?? null,
      todayStats: rows.get(today),
      series,
      online: { today: curve(today), yesterday: curve(yesterday) },
      recentJoins,
      staff,
    }
  }

  /** 管理员手动刷新：距上次采集不到 1 分钟就不再拉。 */
  async function refresh() {
    if (!running && now() - state.lastSyncAt >= MANUAL_GAP) sync()
    if (running) await running
  }

  function start() {
    const loop = () => {
      if (closed) return
      sync().finally(() => {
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

  /** 最近一次采集到的成员名单 { guildId, byId, at }，推广渠道用它把被邀请的人对上成员。 */
  const latestMembers = () => latest

  return { start, sync, refresh, record, onJoin, onExit, dashboard, latestMembers, close, state }
}
