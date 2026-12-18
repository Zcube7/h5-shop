import { ERR } from '../api/errors.js'
import { boosterRankOrder, ROLE } from '../constants/staff.js'
import { boosterProfile } from './boosterProfiles.js'
import { fail } from './util.js'

const BOOSTER = [ROLE.BOOSTER]
export const PARTNER_ROUTE_ROLES = {
  'GET /admin/booster/partner': BOOSTER,
  'POST /admin/booster/partner/invite': BOOSTER,
  'POST /admin/booster/partner/respond': BOOSTER,
  'POST /admin/booster/partner/cancel': BOOSTER,
  'POST /admin/booster/partner/unbind': BOOSTER,
}

// 每份邀请只存一条 { from, to, accepted }，接受后双方共用同一条固排记录。
const involves = (link, id) => link.from === id || link.to === id
const eligible = (s) => s.role === ROLE.BOOSTER && s.status === 'active' && !!s.passwordHash

function publicPerson(s, profiles) {
  const { rank, avatar, kookAvatar } = boosterProfile(s, profiles)
  return { id: s.id, name: s.name, avatar, ...(kookAvatar && { kookAvatar }), rank, online: !!s.online }
}

function peerId(links, id) {
  const pair = links.find((link) => link.accepted && involves(link, id))
  return pair && (pair.from === id ? pair.to : pair.from)
}

// 休息中仍可管理固排，停用、转岗和未开通登录的资料不参与。
export function partnerOf(ctx, boosterId) {
  const other = peerId(ctx.load('partners'), boosterId)
  if (!other) return null
  const staff = ctx.load('staff').filter(eligible)
  const peer = staff.find((s) => s.id === other)
  return peer && staff.some((s) => s.id === boosterId) ? publicPerson(peer, ctx.kookProfiles?.()) : null
}

// 派单台和员工列表共用一次批量查询。只展示已确认的搭档，不公开待处理的邀请。
export function dispatchPartners(ctx, staff) {
  const people = new Map(staff.filter(eligible).map(({ id, name }) => [id, { id, name }]))
  const partners = new Map()
  for (const { from, to, accepted } of ctx.load('partners')) {
    if (!accepted || from === to || !people.has(from) || !people.has(to)) continue
    if (partners.has(from) || partners.has(to)) continue
    partners.set(from, people.get(to))
    partners.set(to, people.get(from))
  }
  return partners
}

// 停用或转岗也应移除邀请和固排，避免恢复账号后旧关系重新生效。
export function dropPartnerLinks(ctx, boosterId, onUnbind) {
  const links = ctx.load('partners')
  const remaining = links.filter((link) => !involves(link, boosterId))
  if (remaining.length === links.length) return
  const other = peerId(links, boosterId)
  ctx.save('partners', remaining)
  if (other) onUnbind?.(ctx, [boosterId, other])
}

function state(ctx, id) {
  const people = new Map(ctx.load('staff').filter(eligible).map((s) => [s.id, s]))
  if (!people.has(id)) fail(ERR.FORBIDDEN, '仅已启用的打手账号可管理固排')
  const links = ctx.load('partners').filter((link) => people.has(link.from) && people.has(link.to))
  return { people, links, profiles: ctx.kookProfiles?.() }
}

function view({ people, links, profiles }, id) {
  const person = (s) => publicPerson(s, profiles)
  const peer = peerId(links, id)
  const result = { partner: null, incoming: [], outgoing: [], candidates: [] }
  if (peer) {
    result.partner = person(people.get(peer))
    return result
  }
  const excluded = new Set([id])
  for (const { from, to, accepted } of links) {
    if (accepted) {
      excluded.add(from)
      excluded.add(to)
    } else if (from === id) {
      excluded.add(to)
      result.outgoing.push(person(people.get(to)))
    } else if (to === id) {
      excluded.add(from)
      result.incoming.push(person(people.get(from)))
    }
  }
  result.candidates = [...people.values()].filter((s) => !excluded.has(s.id)).map(person)
    .sort((a, b) => Number(b.online) - Number(a.online) || boosterRankOrder(a.rank) - boosterRankOrder(b.rank))
  return result
}

export function partnerRoutes(ctx, onUnbind) {
  function update(action, { boosterId: other, accept }, { me: { id } }) {
    if (typeof other !== 'string' || !other.trim() || other === id) fail(ERR.BAD_REQUEST, '请选择另一名打手')
    if (action === 'respond' && typeof accept !== 'boolean') fail(ERR.BAD_REQUEST, '请选择接受或拒绝邀请')
    const data = state(ctx, id)
    const { links, people } = data
    const current = peerId(links, id)
    if (action === 'unbind') {
      if (current !== other) fail(ERR.STATE, '当前固排已变更，请刷新后重试')
      dropPartnerLinks(ctx, id, onUnbind)
      return view(state(ctx, id), id)
    }
    if (current) fail(ERR.STATE, '请先解除当前固排')
    if (!people.has(other) || peerId(links, other)) fail(ERR.STATE, '对方已不可选，请刷新后重试')

    const invite = links.find((link) => involves(link, id) && involves(link, other))
    if (action === 'invite') {
      if (invite) fail(ERR.STATE, '你们之间已有待处理的固排邀请')
      links.unshift({ from: id, to: other, accepted: false })
    } else {
      // 只有邀请人能撤回，只有被邀请人能回应。
      if (!invite || invite.from !== (action === 'cancel' ? id : other)) fail(ERR.STATE, '邀请已失效，请刷新后重试')
      if (action === 'respond' && accept) {
        data.links = links.filter((link) => !involves(link, id) && !involves(link, other))
        data.links.push({ ...invite, accepted: true })
      } else {
        data.links = links.filter((link) => link !== invite)
      }
    }
    ctx.save('partners', data.links)
    return view(data, id)
  }

  return {
    'GET /admin/booster/partner': (_, { me }) => view(state(ctx, me.id), me.id),
    'POST /admin/booster/partner/invite': (input, meta) => update('invite', input, meta),
    'POST /admin/booster/partner/respond': (input, meta) => update('respond', input, meta),
    'POST /admin/booster/partner/cancel': (input, meta) => update('cancel', input, meta),
    'POST /admin/booster/partner/unbind': (input, meta) => update('unbind', input, meta),
  }
}
