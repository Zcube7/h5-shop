import { ERR } from '../api/errors.js'
import { boosterRankOrder, ROLE } from '../constants/staff.js'
import { FAMILY_SIZES, FAMILY_FIRST_PICK } from '../constants/vip.js'
import { boosterProfile } from './boosterProfiles.js'
import { summarizeByUser, vipLevelOf } from './stats.js'
import { fail, paginate, trimStr } from './util.js'

const isActive = (s) => s?.role === ROLE.BOOSTER && s.status === 'active'

// 玩家确认的成员按加入顺序排在前面，后面是管理员另行登记的成员。
// 等级下降不解锁旧名单，折扣只取当前等级允许的前 N 位。
export function fixedFamilyIds(user) {
  return user?.familyLockedAt == null ? [] : user.familyIds.slice(0, user.familyLockedCount ?? FAMILY_FIRST_PICK)
}

function member(id, staff, withAvatar, profiles) {
  const record = staff.get(id)
  const s = record?.role === ROLE.BOOSTER ? record : null
  const { rank, avatar, kookAvatar } = s ? boosterProfile(s, profiles) : {}
  return {
    id, name: s?.name || '原打手', rank: rank || '', active: isActive(s),
    ...(withAvatar && { avatar: avatar || '' }),
    ...(withAvatar && kookAvatar && { kookAvatar }),
  }
}

// 用户详情、派单只需要玩家确认的成员，不带生日、其他小窝成员或员工账号。
export function lockedFamily(user, staff, withAvatar = false, profiles) {
  if (user?.familyLockedAt == null) return null
  return { lockedAt: user.familyLockedAt, members: fixedFamilyIds(user).map((id) => member(id, staff, withAvatar, profiles)) }
}

const staffMap = (ctx) => new Map(ctx.load('staff').map((s) => [s.id, s]))

export function buyerFamily(ctx, user) {
  const thresholds = ctx.settings().vipThresholds
  const spent = summarizeByUser(ctx.load('orders')).get(user.id)?.spent || 0
  const level = vipLevelOf(spent, thresholds, user.vipFloor)
  const limit = FAMILY_SIZES[level]
  const eligible = user.status === 'active' && limit >= FAMILY_FIRST_PICK
  const fixed = new Set(fixedFamilyIds(user))
  const existing = new Set(user.familyIds || [])
  const result = {
    level, limit, eligible, threshold: thresholds[0], disabled: user.status !== 'active',
    remaining: Math.max(0, limit - fixed.size),
    free: Math.max(0, limit - existing.size),
    lockedAt: null, members: [], candidates: [],
  }
  if (!eligible && user.familyLockedAt == null) return result

  const staff = staffMap(ctx)
  const profiles = ctx.kookProfiles?.()
  const locked = lockedFamily(user, staff, true, profiles)
  if (locked) Object.assign(result, locked)
  if (!eligible || !result.remaining) return result

  // 绑定长期权益，不要求此刻空闲。实际下单仍校验打手是否可接单。
  const games = new Map(ctx.load('categories').map((c) => [c.id, c.label || c.name]))
  result.candidates = [...staff.values()].filter((s) => isActive(s) && (!ctx.real || s.passwordHash) && !fixed.has(s.id)).map((s) => ({
    ...member(s.id, staff, true, profiles), inFamily: existing.has(s.id),
    games: s.games.map((id) => games.get(id)).filter(Boolean),
  })).sort((a, b) => boosterRankOrder(a.rank) - boosterRankOrder(b.rank))
  return result
}

export function lockFamily(ctx, users, user, input) {
  const state = buyerFamily(ctx, user)
  const fixed = fixedFamilyIds(user)
  if (fixed.length && !state.remaining) fail(ERR.STATE, '当前名额已用完，已确认的打手不能更换')
  if (!state.eligible) fail(ERR.FORBIDDEN, state.disabled ? '当前账号已停用' : '达到 VIP1 后才能指定打手')
  const ids = input.boosterIds
  if (!Array.isArray(ids) || !ids.length || new Set(ids).size !== ids.length) {
    fail(ERR.BAD_REQUEST, '请选择打手，名单中不能有重复人员')
  }
  if (!fixed.length && ids.length !== FAMILY_FIRST_PICK) fail(ERR.BAD_REQUEST, '首次请选择两名打手')
  if (ids.some((id) => fixed.includes(id))) fail(ERR.STATE, '已固定的打手不能重复添加')
  if (ids.length > state.remaining) fail(ERR.STATE, '本次选择超出剩余名额')
  const selected = ids.map((id) => state.candidates.find((s) => s.id === id))
  if (selected.some((s) => !s)) fail(ERR.BAD_REQUEST, '所选打手已不可用，请重新选择')
  if (selected.filter((s) => !s.inFamily).length > state.free) {
    fail(ERR.STATE, '超出当前小家庭名额，请优先选择已登记的打手')
  }
  // 一次写入名单和锁定时间，保留管理员此前登记的额外成员。
  user.familyIds = [...new Set([...fixed, ...ids, ...(user.familyIds || [])])]
  user.familyLockedCount = fixed.length + ids.length
  user.familyLockedAt = ctx.now()
  ctx.save('users', users)
  return buyerFamily(ctx, user)
}

export function familyList(ctx, { keyword, page, size }) {
  const term = trimStr(keyword).toLowerCase()
  const staff = staffMap(ctx)
  const profiles = ctx.kookProfiles?.()
  const users = ctx.load('users')
    .filter((u) => u.familyLockedAt != null)
    .filter((u) => !term || [u.id, u.nickname, ...fixedFamilyIds(u).map((id) => staff.get(id)?.name || '')]
      .some((text) => text.toLowerCase().includes(term)))
    .sort((a, b) => b.familyLockedAt - a.familyLockedAt)
  const result = paginate(users, page, size, 100)
  const sums = summarizeByUser(ctx.load('orders'))
  const thresholds = ctx.settings().vipThresholds
  result.list = result.list.map((u) => ({
    id: u.id, nickname: u.nickname, vipLevel: vipLevelOf(sums.get(u.id)?.spent || 0, thresholds, u.vipFloor),
    ...lockedFamily(u, staff, true, profiles),
  }))
  return result
}
