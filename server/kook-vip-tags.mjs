// 读取 KOOK 服务器身份组（角色）列表并按名称自动识别 VIP1～VIP6 对应词条（仅管理员可调用）。
import { extractKookRoleColors, VIP_NAMES } from '../src/constants/vip.js'
import { classify } from './kook-import.mjs'

/** 按 KOOK 身份组名称识别对应的商城 VIP 等级（1～6），未命中返回 0。 */
export function matchVipLevel(roleName) {
  const raw = String(roleName || '').trim()
  if (!raw) return 0
  const c = classify({ nickname: '', tag: raw })
  if (c.kind === 'customer' && c.vipFloor >= 1 && c.vipFloor < VIP_NAMES.length) {
    return c.vipFloor
  }
  const m = /^vip\s*([1-6])(?:\b|[^0-9])/i.exec(raw)
  if (m) return Number(m[1])
  return 0
}

/** 整理 KOOK 接口返回的角色列表（排除 role_id = 0 的 @全体成员），提取十六进制颜色与渐变色。 */
export function normalizeKookRoles(rawRoles = []) {
  return (Array.isArray(rawRoles) ? rawRoles : [])
    .filter((r) => r?.role_id != null && String(r.role_id) !== '0')
    .map((r) => {
      const id = String(r.role_id)
      const name = String(r.name || `角色 ${id}`).trim()
      const { color, colorEnd } = extractKookRoleColors(r)
      return {
        id,
        name,
        rawColor: Number(r.color || 0),
        color,
        colorEnd,
        position: Number(r.position ?? 0),
        hoist: Boolean(r.hoist),
        vipLevel: matchVipLevel(name),
      }
    })
}

/** 为 VIP1～VIP6 挑出每个等级优先匹配的 KOOK 角色（按服务器角色顺序取首个命中项）。 */
export function matchRolesForVipLevels(roles = []) {
  const matched = {}
  for (let lv = 1; lv < VIP_NAMES.length; lv++) {
    matched[lv] = roles.find((r) => r.vipLevel === lv) || null
  }
  return matched
}

/** 读取服务器列表及目标服务器的全部角色和 VIP 自动匹配结果。 */
export async function loadKookVipRoles(call, { guildId = '', settings = {} } = {}) {
  const guildList = await call.get('/guild/list', { page_size: 50 })
  const guilds = (guildList?.items || []).map((g) => ({ id: String(g.id), name: String(g.name || '') }))
  const guildNameById = new Map(guilds.map((g) => [g.id, g.name]))
  const hasGuild = (id) => Boolean(id && guilds.some((g) => g.id === id))

  let id = hasGuild(guildId)
    ? guildId
    : hasGuild(settings.guildId)
      ? settings.guildId
      : hasGuild(settings.welcomeGuildId)
        ? settings.welcomeGuildId
        : ''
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
  let roles = []
  if (id) {
    const view = await call.get('/guild/view', { guild_id: id })
    guildName = String(view?.name || guildNameById.get(id) || '')
    let rawRoles = Array.isArray(view?.roles) ? view.roles : []
    if (!rawRoles.length) {
      const list = await call.get('/guild-role/list', { guild_id: id, page_size: 50 }).catch(() => null)
      rawRoles = Array.isArray(list?.items) ? list.items : []
    }
    roles = normalizeKookRoles(rawRoles)
  }

  return {
    tokenConfigured: true,
    guilds,
    guildId: id,
    guildName,
    roles,
    matched: matchRolesForVipLevels(roles),
  }
}
