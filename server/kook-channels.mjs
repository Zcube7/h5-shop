// KOOK 频道列表、频道名称解析与频道成员权限管理（仅管理员可调用）。
import { ROLE_TEXT } from '../src/constants/staff.js'
import { fail } from '../src/mock/util.js'

export const PERM_ADMIN = 1 << 0
export const PERM_VIEW_CHANNEL = 1 << 11
export const PERM_SEND_MESSAGE = 1 << 12
export const PERM_DEFAULT_ACCESS = PERM_VIEW_CHANNEL | PERM_SEND_MESSAGE

const GUILD_CACHE_TTL = 2 * 60e3
const MAX_CACHED_GUILDS = 5
const MAX_USER_PAGES = 40
const MAX_CHANNEL_PAGES = 5

const STAFF_ROLES_BY_KIND = {
  cs: ['admin', 'cs'],
  booster: ['booster'],
}

const isPrivateChannel = (overwrites) => {
  const everyone = (overwrites || []).find((o) => String(o.role_id) === '0')
  return Boolean(everyone && (Number(everyone.deny || 0) & PERM_VIEW_CHANNEL) !== 0)
}

const staffBrief = (s) => ({
  id: s.id,
  name: s.name,
  role: s.role,
  roleText: ROLE_TEXT[s.role] || s.role,
  rank: s.profile?.rank || '',
})

/** 读取服务器文字频道列表、解析指定频道名称，并顺带读取机器人资料（名称与头像）。 */
export async function loadChannels(call, { guildId = '', channelIds = [], settings = {} }) {
  const [guildList, me] = await Promise.all([
    call.get('/guild/list', { page_size: 50 }),
    call.get('/user/me').catch(() => null),
  ])
  const guilds = (guildList?.items || []).map((g) => ({ id: String(g.id), name: String(g.name || '') }))
  const guildNameById = new Map(guilds.map((g) => [g.id, g.name]))
  const hasGuild = (id) => Boolean(id && guilds.some((g) => g.id === id))

  let id = hasGuild(guildId) ? guildId : hasGuild(settings.guildId) ? settings.guildId : ''
  if (!id) {
    const channel = settings.boosterChannelId || settings.csChannelId
    if (channel) {
      try {
        id = String((await call.get('/channel/view', { target_id: channel }))?.guild_id || '')
      } catch {
        id = ''
      }
    }
    if (!hasGuild(id)) id = guilds[0]?.id || ''
  }

  let guildName = ''
  let channels = []
  if (id) {
    const view = await call.get('/guild/view', { guild_id: id })
    guildName = String(view?.name || guildNameById.get(id) || '')
    const raw = Array.isArray(view?.channels) ? view.channels : []
    const categoryMap = new Map(
      raw.filter((c) => c.is_category || Number(c.type) === 0).map((c) => [String(c.id), String(c.name || '')]),
    )
    let textChannels = raw.filter((c) => !c.is_category && Number(c.type) === 1)
    if (!textChannels.length) {
      textChannels = []
      for (let page = 1; page <= MAX_CHANNEL_PAGES; page++) {
        const data = await call.get('/channel/list', { guild_id: id, type: 1, page, page_size: 50 })
        textChannels.push(...(data?.items || []))
        if (page >= (data?.meta?.page_total || 1)) break
      }
    }
    channels = textChannels.map((c) => ({
      id: String(c.id),
      name: String(c.name || ''),
      parentName: categoryMap.get(String(c.parent_id || '')) || '',
      guildId: id,
      guildName,
      isPrivate: isPrivateChannel(c.permission_overwrites),
    }))
  }

  const byId = new Map(channels.map((c) => [c.id, c]))
  const resolved = {}
  const targets = [...new Set(channelIds.filter((cid) => /^\d{1,20}$/.test(cid)))].slice(0, 10)
  for (const cid of targets) {
    if (byId.has(cid)) {
      resolved[cid] = byId.get(cid)
      continue
    }
    try {
      const v = await call.get('/channel/view', { target_id: cid })
      if (!v?.id && !v?.name) {
        resolved[cid] = null
        continue
      }
      const cGuildId = String(v.guild_id || '')
      resolved[cid] = {
        id: String(v.id || cid),
        name: String(v.name || ''),
        parentName: '',
        guildId: cGuildId,
        guildName: guildNameById.get(cGuildId) || '',
        type: Number(v.type || 1),
        isPrivate: isPrivateChannel(v.permission_overwrites),
      }
    } catch {
      resolved[cid] = null
    }
  }

  return {
    guilds,
    guildId: id,
    guildName,
    channels,
    resolved,
    bot: me
      ? {
          id: String(me.id || ''),
          username: String(me.username || ''),
          avatar: String(me.avatar || ''),
        }
      : null,
  }
}

/** 计算频道内可见成员、被禁止查看的成员、其他服务器成员以及对应员工绑定状态。 */
export function computeChannelMembers({
  channel,
  overwrites = [],
  permissionUsers = [],
  guildView = {},
  rawMembers = [],
  staff = [],
  kind = '',
}) {
  const ownerId = String(guildView?.user_id || '')
  const rolesById = new Map(
    (guildView?.roles || []).map((r) => [
      String(r.role_id),
      { id: String(r.role_id), name: String(r.name || ''), permissions: Number(r.permissions || 0) },
    ]),
  )
  const overwriteByRole = new Map(
    (overwrites || []).map((o) => [
      String(o.role_id),
      { allow: Number(o.allow || 0), deny: Number(o.deny || 0) },
    ]),
  )
  const everyoneOw = overwriteByRole.get('0')
  const isPrivate = Boolean(everyoneOw && (everyoneOw.deny & PERM_VIEW_CHANNEL) !== 0)

  const userOwById = new Map()
  for (const u of permissionUsers || []) {
    const uid = String(u.user?.id ?? u.user_id ?? '')
    if (!uid) continue
    userOwById.set(uid, {
      allow: Number(u.allow || 0),
      deny: Number(u.deny || 0),
      user: u.user || null,
    })
  }

  const mergedRaw = []
  const seenIds = new Set()
  for (const m of rawMembers || []) {
    if (m.bot) continue
    const uid = String(m.id || '')
    if (!uid || seenIds.has(uid)) continue
    seenIds.add(uid)
    mergedRaw.push(m)
  }
  for (const [uid, uow] of userOwById) {
    if (seenIds.has(uid) || uow.user?.bot) continue
    seenIds.add(uid)
    const u = uow.user || {}
    mergedRaw.push({
      id: uid,
      nickname: u.nickname || u.username || uid,
      username: u.username || '',
      identify_num: u.identify_num || '',
      avatar: u.avatar || '',
      roles: Array.isArray(u.roles) ? u.roles : [],
    })
  }

  const staffByKookId = new Map(
    staff.filter((s) => s.status === 'active' && s.kookId).map((s) => [String(s.kookId), s]),
  )

  const allMembers = mergedRaw.map((m) => {
    const id = String(m.id)
    const isOwner = Boolean(ownerId && id === ownerId)
    const memberRoles = (m.roles || []).map((rid) => rolesById.get(String(rid))).filter(Boolean)
    const isGuildAdmin = isOwner || memberRoles.some((r) => (r.permissions & PERM_ADMIN) !== 0)
    const uow = userOwById.get(id)

    let effective
    if (isGuildAdmin) {
      effective = { canView: true, canSend: true, access: 'allowed', source: isOwner ? 'owner' : 'admin' }
    } else if (uow && (uow.deny & PERM_VIEW_CHANNEL) !== 0) {
      effective = { canView: false, canSend: false, access: 'denied', source: 'user_deny' }
    } else if (uow && (uow.allow & PERM_VIEW_CHANNEL) !== 0) {
      effective = {
        canView: true,
        canSend: (uow.deny & PERM_SEND_MESSAGE) === 0,
        access: 'allowed',
        source: 'user',
      }
    } else {
      const roleAllow = memberRoles.some((r) => ((overwriteByRole.get(r.id)?.allow || 0) & PERM_VIEW_CHANNEL) !== 0)
      const roleDeny = memberRoles.some((r) => ((overwriteByRole.get(r.id)?.deny || 0) & PERM_VIEW_CHANNEL) !== 0)
      if (roleAllow) effective = { canView: true, canSend: true, access: 'allowed', source: 'role' }
      else if (roleDeny) effective = { canView: false, canSend: false, access: 'none', source: 'role_deny' }
      else if (isPrivate) effective = { canView: false, canSend: false, access: 'none', source: 'none' }
      else effective = { canView: true, canSend: true, access: 'allowed', source: 'everyone' }
    }

    const linkedStaff = staffByKookId.get(id)
    return {
      id,
      nickname: String(m.nickname || m.username || id).trim(),
      username: String(m.username || ''),
      identifyNum: String(m.identify_num || ''),
      avatar: String(m.avatar || ''),
      roleNames: memberRoles.map((r) => r.name),
      ...effective,
      hasUserOverwrite: Boolean(uow),
      staff: linkedStaff ? staffBrief(linkedStaff) : null,
    }
  })

  const memberById = new Map(allMembers.map((m) => [m.id, m]))
  const byName = (a, b) => a.nickname.localeCompare(b.nickname, 'zh-CN')

  const channelMembers = allMembers
    .filter((m) => m.canView)
    .sort((a, b) => {
      const sa = a.staff ? 0 : 1
      const sb = b.staff ? 0 : 1
      if (sa !== sb) return sa - sb
      const ua = a.source === 'user' ? 0 : 1
      const ub = b.source === 'user' ? 0 : 1
      if (ua !== ub) return ua - ub
      return byName(a, b)
    })

  const deniedMembers = allMembers.filter((m) => m.access === 'denied').sort(byName)
  const otherMembers = allMembers.filter((m) => !m.canView && m.access !== 'denied').sort(byName)

  const roleOverwrites = (overwrites || []).map((o) => {
    const roleId = String(o.role_id)
    const allow = Number(o.allow || 0)
    const deny = Number(o.deny || 0)
    return {
      roleId,
      roleName: roleId === '0' ? '@全体成员' : rolesById.get(roleId)?.name || `角色 ${roleId}`,
      allowView: (allow & PERM_VIEW_CHANNEL) !== 0,
      denyView: (deny & PERM_VIEW_CHANNEL) !== 0,
    }
  })

  const allowedRoles = STAFF_ROLES_BY_KIND[kind] || ['admin', 'cs', 'booster']
  const staffList = staff
    .filter((s) => s.status === 'active' && allowedRoles.includes(s.role))
    .map((s) => {
      const kookId = String(s.kookId || '')
      const m = kookId ? memberById.get(kookId) : null
      return {
        ...staffBrief(s),
        kookId,
        member: m ? { id: m.id, nickname: m.nickname, username: m.username, identifyNum: m.identifyNum } : null,
        inChannel: Boolean(m?.canView),
        access: m ? m.access : kookId ? 'away' : 'unlinked',
        source: m?.source || '',
      }
    })

  return {
    channel: {
      id: String(channel.id),
      name: String(channel.name || ''),
      guildId: String(channel.guildId || ''),
      guildName: String(channel.guildName || ''),
      isPrivate,
    },
    roleOverwrites,
    channelMembers,
    deniedMembers,
    otherMembers,
    staff: staffList,
    counts: {
      inChannel: channelMembers.length,
      denied: deniedMembers.length,
      guildTotal: allMembers.length,
      staffTotal: staffList.length,
      staffBound: staffList.filter((s) => s.kookId).length,
      staffInChannel: staffList.filter((s) => s.inChannel).length,
    },
  }
}

/** 读取指定频道详情、权限覆盖、服务器成员并计算频道成员与员工绑定状态。 */
export async function loadChannelMembers(call, { channelId, kind = '', staff = [], cache = new Map(), refresh = false, now = Date.now }) {
  const view = await call.get('/channel/view', { target_id: channelId })
  const guildId = String(view?.guild_id || '')
  if (!guildId) fail(404, '未找到该 KOOK 频道')

  let perm = null
  try {
    perm = await call.get('/channel-role/index', { channel_id: channelId })
  } catch {
    perm = null
  }

  let entry = !refresh ? cache.get(guildId) : null
  if (!entry || now() > entry.expiresAt) {
    const guildView = await call.get('/guild/view', { guild_id: guildId })
    const rawMembers = []
    for (let page = 1; page <= MAX_USER_PAGES; page++) {
      const data = await call.get('/guild/user-list', { guild_id: guildId, page, page_size: 50 })
      rawMembers.push(...(data?.items || []))
      if (page >= (data?.meta?.page_total || 1)) break
    }
    entry = { guildView, rawMembers, expiresAt: now() + GUILD_CACHE_TTL }
    if (cache.size >= MAX_CACHED_GUILDS) {
      const oldestKey = cache.keys().next().value
      if (oldestKey !== undefined) cache.delete(oldestKey)
    }
    cache.set(guildId, entry)
  }

  return computeChannelMembers({
    channel: {
      id: String(view.id || channelId),
      name: String(view.name || ''),
      guildId,
      guildName: String(entry.guildView?.name || ''),
    },
    overwrites: perm?.permission_overwrites ?? view.permission_overwrites ?? [],
    permissionUsers: perm?.permission_users ?? view.permission_users ?? [],
    guildView: entry.guildView,
    rawMembers: entry.rawMembers,
    staff,
    kind,
  })
}

const PERM_MISSING_MESSAGE = '机器人没有修改频道权限的能力，请在 KOOK 服务器角色设置中为机器人勾选「管理角色权限」或「频道管理」后重试'

function isPermError(err) {
  return err?.name === 'KookError' && (err.auth || err.status === 403 || err.code === 40300)
}

/** 调整单个 KOOK 用户在指定频道中的个人权限（允许进入 / 禁止查看 / 清除个人权限）。 */
export async function updateChannelUser(call, { channelId, userId, action }) {
  if (action === 'allow' || action === 'deny') {
    try {
      await call('/channel-role/create', { channel_id: channelId, type: 'user_id', value: userId })
    } catch (err) {
      if (isPermError(err)) fail(403, PERM_MISSING_MESSAGE)
      const isAlreadyExists = err?.name === 'KookError' && (err.status === 400 || (err.code >= 40000 && err.code < 50000))
      if (!isAlreadyExists) {
        if (err?.name === 'KookError') fail(502, err.message)
        throw err
      }
    }
    try {
      await call('/channel-role/update', {
        channel_id: channelId,
        type: 'user_id',
        value: userId,
        allow: action === 'allow' ? PERM_DEFAULT_ACCESS : 0,
        deny: action === 'deny' ? PERM_VIEW_CHANNEL : 0,
      })
    } catch (err) {
      if (isPermError(err)) fail(403, PERM_MISSING_MESSAGE)
      if (err?.name === 'KookError') fail(502, err.message)
      throw err
    }
  } else if (action === 'remove') {
    try {
      await call('/channel-role/delete', { channel_id: channelId, type: 'user_id', value: userId })
    } catch (err) {
      if (isPermError(err)) fail(403, PERM_MISSING_MESSAGE)
      if (err?.name === 'KookError') fail(502, err.message)
      throw err
    }
  }
  return { ok: true, channelId, userId, action }
}
