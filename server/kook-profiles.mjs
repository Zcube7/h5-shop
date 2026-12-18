// 复用看板的一次成员采集。只保存已经绑定的账号，不改名册、员工档案、登录凭据或会员权益。
import { safeKookAvatar } from '../src/utils/kookAvatar.js'

const text = value => typeof value === 'string' ? value.trim() : ''
const isId = id => /^[1-9]\d{0,19}$/.test(id)
// 尚未指定服务器时，切换派单频道也要先隐藏旧服资料，直到下一轮确认新频道属于哪个服。
export const sourceOf = s => s.guildId ? 'guild:' + s.guildId : 'channel:' + (s.boosterChannelId || s.csChannelId || '')
const configuredSource = sql => sourceOf(sql.prepare(`SELECT doc->>'$.kook.guildId' AS guildId,
  doc->>'$.kook.boosterChannelId' AS boosterChannelId, doc->>'$.kook.csChannelId' AS csChannelId
  FROM settings WHERE id=1`).get() || {})
const currentGuild = (sql, guildId) => {
  const source = configuredSource(sql)
  return isId(guildId) && (source.startsWith('channel:') || source === 'guild:' + guildId)
}
const avatarOf = member => safeKookAvatar(member.avatar) || safeKookAvatar(member.vip_avatar)

export function readBuyerAvatar(sql, userId) {
  const row = sql.prepare(`SELECT p.avatar FROM customer_roster c JOIN kook_profiles p USING(kook_id)
    WHERE c.user_id=? AND p.source=?`).get(userId, configuredSource(sql))
  return safeKookAvatar(row?.avatar)
}

export function readKookProfiles(sql) {
  const rows = sql.prepare(`SELECT p.* FROM kook_profiles p JOIN kook_profile_targets t USING(kook_id)
    WHERE p.source=?`).all(configuredSource(sql))
  return new Map(rows.map(r => [r.kook_id, {
    username: r.username, identifyNum: r.identify_num, nickname: r.nickname,
    avatar: safeKookAvatar(r.avatar), roles: JSON.parse(r.roles), aliases: JSON.parse(r.aliases),
    online: r.online == null ? null : !!r.online, inGuild: !!r.in_guild,
    activeAt: r.active_at, syncedAt: r.synced_at,
  }]))
}

// 网关事件可能在翻页期间到达。状态先跟随事件，下一轮完整名单再补角色和在线状态。
export function setProfilePresence(sql, guildId, id, present, at) {
  sql.prepare(`UPDATE kook_profiles SET in_guild=?,online=NULL,roles='[]',synced_at=max(synced_at,?)
    WHERE guild_id=? AND kook_id=?`).run(Number(present), at, guildId, id)
}

// 和看板在同一个同步事务中执行。accepted 已排除机器人、旧的进服记录和过时的翻页结果。
export function writeKookProfiles(sql, { guildId, accepted, guildRoles, at, complete }) {
  if (!currentGuild(sql, guildId)) return
  sql.prepare(`DELETE FROM kook_profiles WHERE guild_id<>?
    OR kook_id NOT IN (SELECT kook_id FROM kook_profile_targets)`).run(guildId)
  const targets = new Set(sql.prepare('SELECT kook_id FROM kook_profile_targets').all().map(r => r.kook_id).filter(isId))
  if (!targets.size) return
  const source = configuredSource(sql)
  sql.prepare('UPDATE kook_profiles SET source=? WHERE source<>?').run(source, source)
  const previous = readKookProfiles(sql)
  const names = new Map((guildRoles || []).map(role => [String(role.role_id), text(role.name)]))
  const upsert = sql.prepare(`INSERT INTO kook_profiles
    (guild_id,kook_id,source,nickname,username,identify_num,avatar,roles,aliases,online,active_at,in_guild,synced_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,1,?)
    ON CONFLICT(guild_id,kook_id) DO UPDATE SET
      nickname=excluded.nickname,username=excluded.username,identify_num=excluded.identify_num,
      avatar=excluded.avatar,roles=excluded.roles,aliases=excluded.aliases,online=excluded.online,
      active_at=excluded.active_at,in_guild=1,synced_at=excluded.synced_at,retry_at=NULL`)
  for (const m of accepted) {
    const id = String(m.id)
    if (!targets.delete(id)) continue
    const old = previous.get(id)
    const username = text(m.username) || old?.username || ''
    const nickname = text(m.nickname) || (m.nickname == null && old?.nickname) || username
    const aliases = new Set(old?.aliases || [])
    if (old?.nickname && nickname !== old.nickname) aliases.add(old.nickname)
    aliases.delete(nickname)
    const roles = Array.isArray(m.roles) && (!m.roles.length || names.size)
      ? [...new Set(m.roles.map(value => names.get(String(value))).filter(Boolean))]
      : old?.roles || []
    const active = Number(m.active_time)
    const activeAt = Math.max(old?.activeAt || 0, Number.isSafeInteger(active) ? active : 0) || null
    upsert.run(guildId, id, source, nickname, username, text(m.identify_num) || old?.identifyNum || '',
      avatarOf(m) || old?.avatar || '', JSON.stringify(roles), JSON.stringify([...aliases]),
      typeof m.online === 'boolean' ? Number(m.online) : null, activeAt, at)
  }
  if (!complete) return
  // 仍在活动表中的人可能刚刚进服，或本次名单异常缩小。不能因一次漏页误标已退出。
  const absent = sql.prepare(`INSERT INTO kook_profiles(guild_id,kook_id,source,in_guild,synced_at)
    SELECT ?,?,?,0,? WHERE NOT EXISTS (SELECT 1 FROM kook_member_activity WHERE guild_id=? AND user_id=?)
    ON CONFLICT(guild_id,kook_id) DO UPDATE SET in_guild=0,roles='[]',online=NULL,synced_at=excluded.synced_at`)
  for (const id of targets) absent.run(guildId, id, source, at, guildId, id)
}

// 不在服务器名单且从未拿到头像的绑定账号，只在同一采集轮次内少量补查。
// 查无资料时次日再试。临时故障不占用一天的冷却，限流和鉴权异常时停止本轮补查。
const RETRY_MS = 86400e3
const MAX_LOOKUPS = 3
export async function fillMissingProfiles({ db, call, guildId, at, closed }) {
  const { sql } = db
  if (!currentGuild(sql, guildId)) return
  const missing = sql.prepare(`SELECT p.kook_id FROM kook_profiles p JOIN kook_profile_targets t USING(kook_id)
    WHERE guild_id=? AND synced_at=? AND in_guild=0 AND avatar='' AND (retry_at IS NULL OR retry_at<=?)
    ORDER BY retry_at,p.kook_id LIMIT ?`).all(guildId, at, at, MAX_LOOKUPS)
  for (const { kook_id: id } of missing) {
    if (closed() || !currentGuild(sql, guildId)) break
    const target = sql.prepare(`SELECT 1 FROM kook_profile_targets WHERE kook_id=?`).get(id)
    if (!target) continue
    let m
    try {
      m = await call.get('/user/view', { user_id: id })
    } catch (error) {
      if (error.auth || [401, 403].includes(error.status)) return { warning: '名单外头像补查权限不足，请检查机器人权限。' }
      if (error.retryAt || error.status === 429) return { warning: '名单外头像补查遇到限流，稍后自动重试。', retryAt: error.retryAt || at + 60000 }
      if (!error.status || error.status >= 500) return { warning: '名单外头像补查暂时失败，下轮采集重试。' }
    }
    if (closed() || !currentGuild(sql, guildId)) break
    if (!m || m.bot || String(m.id) !== id) m = {}
    const avatar = avatarOf(m)
    sql.prepare(`UPDATE kook_profiles SET avatar=?,retry_at=?,username=coalesce(nullif(?,''),username),
      identify_num=coalesce(nullif(?,''),identify_num)
      WHERE guild_id=? AND kook_id=? AND in_guild=0 AND synced_at=? AND avatar=''
      AND kook_id IN (SELECT kook_id FROM kook_profile_targets)`)
      .run(avatar, avatar ? null : at + RETRY_MS, text(m.username), text(m.identify_num), guildId, id, at)
  }
}
