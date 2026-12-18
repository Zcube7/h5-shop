// KOOK 身份组与频道权限自动同步（双向打通）：
// 1. 订单结算（首次完成）触发顾客 VIP 升级：授予新等级身份组、移除旧等级身份组，并私信发送 VIP 升级贺卡；
// 2. 后台调整在职打手等级：同步新旧打手等级身份组；仅在等级晋升时私信发送升级贺卡，降级不发；
// 3. 停用员工、解绑或换绑时，收回原账号的派单频道个人权限与员工身份组。
import { BOOSTER_RANKS, boosterRankOrder } from '../src/constants/staff.js'
import { VIP_NAMES } from '../src/constants/vip.js'
import { boosterProfile } from '../src/mock/boosterProfiles.js'
import { kookSettings } from '../src/mock/seed.js'
import { vipLevelOf } from '../src/mock/stats.js'
import { fail } from '../src/mock/util.js'
import { boosterUpgradeCard, vipUpgradeCard } from './kook-cards.mjs'
import { classify } from './kook-import.mjs'

const BATCH = 20
const BACKOFF = [10e3, 60e3, 5 * 60e3, 30 * 60e3, 30 * 60e3]
export const ROLE_MAX_ATTEMPTS = BACKOFF.length + 1
export const ROLE_TASK_STATUSES = ['queued', 'sent', 'blocked', 'skipped', 'failed']

const TOKEN_AUTH_CODES = new Set([401, 40100, 40101, 40102, 40103])

function isTokenAuthError(err) {
  return err?.name === 'KookError' && (err.status === 401 || TOKEN_AUTH_CODES.has(err.code))
}

function isPermOrHierarchyError(err) {
  if (err?.name !== 'KookError' || isTokenAuthError(err)) return false
  if (err.status === 403 || err.code === 403 || err.code === 40300) return true
  return /无权限|没有权限|权限不足|角色位置|顺位|hierarchy|permission/i.test(err.message || '')
}

function isDmBlockedError(err) {
  if (err?.name !== 'KookError' || isTokenAuthError(err)) return false
  if (err.status === 403 || err.code === 403 || err.code === 40300) return true
  return /私信|拒收|拉黑|屏蔽/.test(err.message || '')
}

function isClientBusinessError(err) {
  return err?.name === 'KookError' && !isTokenAuthError(err) && err.retryAt == null && (
    err.status === 400 || (typeof err.code === 'number' && err.code >= 40000 && err.code < 50000)
  )
}

function isBenignChannelDeleteError(err) {
  return isClientBusinessError(err) && /不存在|没有|未设置|not\s*exist|not\s*found/i.test(err.message || '')
}

function isBenignRoleGrantError(err) {
  return isClientBusinessError(err) && /已有|已拥有|已经拥有|重复|already/i.test(err.message || '')
}

function isBenignRoleRevokeError(err) {
  return isClientBusinessError(err) && /没有该角色|未拥有|不存在该角色|没有此角色|not\s*have/i.test(err.message || '')
}

/** 按 KOOK 角色名称给出映射建议，方便后台一键匹配。 */
export function suggestRoleMapping(name) {
  const raw = String(name || '').trim()
  if (!raw) return null
  if (/售后/.test(raw)) return { group: 'extraStaff' }
  if (/客服/.test(raw)) return { group: 'cs' }
  const c = classify({ nickname: '', tag: raw })
  if (c.kind === 'booster') return { group: 'booster', rank: c.rank }
  if (c.kind === 'customer') return { group: 'vip', level: c.vipFloor }
  if (BOOSTER_RANKS.includes(raw)) return { group: 'booster', rank: raw }
  if (/^(?:玩神\s*[⋆·丶-]\s*)?打手(?:组|团)?$/u.test(raw)) return { group: 'extraStaff' }
  const vip = /^vip\s*([1-6])\b/i.exec(raw)
  if (vip) return { group: 'vip', level: Number(vip[1]) }
  if (/^(?:板板|普通顾客|普通会员)$/.test(raw)) return { group: 'vip', level: 0 }
  return null
}

/** 读取服务器列表、指定服务器的可分配角色列表及机器人资料（排除 role_id=0 的 @全体成员）。 */
export async function loadGuildRoles(call, { guildId = '', settings = {} } = {}) {
  const [guildList, me] = await Promise.all([
    call.get('/guild/list', { page_size: 50 }),
    call.get('/user/me').catch(() => null),
  ])
  const guilds = (guildList?.items || []).map((g) => ({ id: String(g.id), name: String(g.name || '') }))
  const guildNameById = new Map(guilds.map((g) => [g.id, g.name]))
  const hasGuild = (id) => Boolean(id && guilds.some((g) => g.id === id))

  let id = hasGuild(guildId)
    ? guildId
    : hasGuild(settings.roleGuildId)
      ? settings.roleGuildId
      : hasGuild(settings.guildId)
        ? settings.guildId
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
    roles = rawRoles
      .filter((r) => r?.role_id != null && String(r.role_id) !== '0')
      .map((r) => {
        const rid = String(r.role_id)
        const rname = String(r.name || `角色 ${rid}`)
        return {
          id: rid,
          name: rname,
          color: Number(r.color || 0),
          position: Number(r.position ?? 0),
          permissions: Number(r.permissions || 0),
          suggested: suggestRoleMapping(rname),
        }
      })
  }

  return {
    guilds,
    guildId: id,
    guildName,
    roles,
    bot: me
      ? {
          id: String(me.id || ''),
          username: String(me.username || ''),
          avatar: String(me.avatar || ''),
        }
      : null,
  }
}

/** 分页查询身份与权限自动同步记录。 */
export function listRoleSyncRecords(sql, { status = '', kind = '', page = 1, pageSize = 20 } = {}) {
  const clauses = []
  const args = []
  if (status) {
    clauses.push('status=?')
    args.push(status)
  }
  if (kind) {
    clauses.push('kind=?')
    args.push(kind)
  }
  const where = clauses.length ? 'WHERE ' + clauses.join(' AND ') : ''
  const total = Number(sql.prepare(`SELECT count(*) AS n FROM kook_role_tasks ${where}`).get(...args).n)
  const rows = sql.prepare(
    `SELECT id,kind,subject_id,subject_name,kook_user_id,guild_id,summary,status,attempts,created_at,sent_at,last_error
     FROM kook_role_tasks ${where}
     ORDER BY id DESC LIMIT ? OFFSET ?`,
  ).all(...args, pageSize, (page - 1) * pageSize)
  const counts = Object.fromEntries([['all', 0], ...ROLE_TASK_STATUSES.map((s) => [s, 0])])
  for (const r of sql.prepare('SELECT status, count(*) AS n FROM kook_role_tasks GROUP BY status').all()) {
    counts[r.status] = Number(r.n)
    counts.all += Number(r.n)
  }
  return {
    total,
    page,
    pageSize,
    counts,
    items: rows.map((r) => ({
      id: Number(r.id),
      kind: r.kind,
      subjectId: r.subject_id,
      subjectName: r.subject_name || '',
      userId: r.kook_user_id || '',
      guildId: r.guild_id || '',
      summary: r.summary || '',
      status: r.status,
      attempts: Number(r.attempts),
      createdAt: Number(r.created_at),
      sentAt: r.sent_at == null ? null : Number(r.sent_at),
      lastError: r.last_error || '',
    })),
  }
}

export function createRoleSyncHandler({
  db,
  call,
  channelCache = new Map(),
  now = Date.now,
  log = console,
  onPause = () => {},
}) {
  const { sql } = db
  const state = { lastError: '', lastTest: null }
  const roleNameCache = new Map() // guildId -> { at, roles: Map<roleId, name> }
  let suppressed = false

  function insertTask({ kind, dedupeKey = null, subjectId, subjectName = '', kookUserId = '', guildId = '', summary = '', payload, at }) {
    sql.prepare(
      `INSERT OR IGNORE INTO kook_role_tasks(
        kind,dedupe_key,subject_id,subject_name,kook_user_id,guild_id,summary,payload,status,created_at,next_at
      ) VALUES(?,?,?,?,?,?,?,?,'queued',?,?)`,
    ).run(kind, dedupeKey, subjectId, subjectName, kookUserId, guildId, summary, JSON.stringify(payload), at, at)
  }

  // 只统计已结单且未退款的订单。写入钩子在订单落库之后调用，重试时也用同一口径复核。
  function settledSpend(userId, orderId) {
    return sql.prepare(`SELECT coalesce(sum(amount), 0) AS total, max(id = ?) AS includesOrder
      FROM orders WHERE user_id = ? AND doc->>'deliveredAt' IS NOT NULL AND status NOT IN ('cancelled', 'refunded')`)
      .get(orderId, userId)
  }

  function customerOf(userId) {
    return sql.prepare(`SELECT c.id, c.kook_id, c.kook_name, u.vip_floor, u.status
      FROM customer_roster c JOIN users u ON u.id = c.user_id WHERE c.user_id = ?`).get(userId)
  }

  // —— 1. 订单写入事务钩子：仅在订单首次完成结算（deliveredAt 从空变为非空）时核算顾客是否升 VIP ——
  function onOrderWrite(oldOrder, newOrder, at) {
    if (suppressed) return
    if (!newOrder || newOrder.status !== 'completed' || newOrder.deliveredAt == null || oldOrder?.deliveredAt != null) return
    const s = db.load('settings')
    const k = kookSettings(s)
    if (!k.roleSyncEnabled || !k.roleGuildId) return

    const customer = customerOf(newOrder.userId)
    if (!customer) return

    const { total } = settledSpend(newOrder.userId, newOrder.id)
    const oldLevel = vipLevelOf(total - newOrder.amount, s.vipThresholds, customer.vip_floor)
    const newLevel = vipLevelOf(total, s.vipThresholds, customer.vip_floor)
    if (newLevel <= oldLevel) return

    const newRoleId = k.vipRoleIds[newLevel] || ''
    const oldRoleId = k.vipRoleIds[oldLevel] || ''
    const grantRoleIds = newRoleId ? [newRoleId] : []
    const revokeRoleIds = oldRoleId && oldRoleId !== newRoleId ? [oldRoleId] : []
    const otherVipRoleIds = Object.entries(k.vipRoleIds)
      .filter(([lv, rid]) => Number(lv) !== newLevel && rid && rid !== newRoleId && rid !== oldRoleId)
      .map(([, rid]) => rid)

    const displayName = customer.kook_name || '老板'
    const dm = newRoleId && k.vipCardEnabled
      ? {
          kind: 'vip',
          name: displayName,
          shopName: s.shopName,
          levelNum: newLevel,
          oldLevelNum: oldLevel,
          roleId: newRoleId,
          template: k.vipCardContent,
          image: k.vipCardImage,
        }
      : null
    insertTask({
      kind: 'vip_upgrade',
      dedupeKey: `vip:${newOrder.id}:${newLevel}`,
      subjectId: newOrder.userId,
      subjectName: displayName,
      kookUserId: customer.kook_id || '',
      guildId: k.roleGuildId,
      summary: `${VIP_NAMES[oldLevel]} → ${VIP_NAMES[newLevel]}（订单 ${newOrder.id}）`,
      payload: {
        orderId: newOrder.id,
        customerId: customer.id,
        oldLevel,
        newLevel,
        grantRoleIds,
        revokeRoleIds,
        otherVipRoleIds,
        deleteChannelIds: [],
        dm,
      },
      at,
    })
  }

  // —— 2. 员工写入事务钩子：仅在管理员或客服操作后台人员管理接口时触发（排除打手自助编辑、导入同步等） ——
  function onStaffWrite(oldStaff, newStaff, actor, at) {
    if (suppressed) return
    if (typeof actor !== 'string' || !actor.startsWith('staff:')) return
    const operatorId = actor.slice('staff:'.length)
    const operator = sql.prepare('SELECT role FROM staff WHERE id=?').get(operatorId)
    if (!operator || !['admin', 'cs'].includes(operator.role)) return

    const s = db.load('settings')
    const k = kookSettings(s)
    if (!k.roleSyncEnabled) return

    const kookId = String(newStaff.kookId || '').trim()
    const oldKookId = String(oldStaff?.kookId || '').trim()
    const disabled = oldStaff?.status === 'active' && newStaff.status === 'disabled'
    // (a) 停用、解绑和换绑时只收回原账号。换绑后继续为新账号排队同步。
    if (oldKookId && (disabled || oldKookId !== kookId)) {
      const deleteChannelIds = [
        ...new Set(
          [k.csChannelId, k.boosterChannelId]
            .map((cid) => String(cid || '').trim())
            .filter((cid) => /^\d{1,20}$/.test(cid)),
        ),
      ]
      const knownRevoke = []
      for (const st of oldKookId === kookId ? [oldStaff, newStaff] : [oldStaff]) {
        if (st.role === 'booster') {
          const rank = boosterProfile(st).rank
          if (rank && k.boosterRoleIds[rank]) knownRevoke.push(k.boosterRoleIds[rank])
        } else if (st.role === 'cs' && k.csRoleId) {
          knownRevoke.push(k.csRoleId)
        }
      }
      const revokeRoleIds = k.roleGuildId ? [...new Set(knownRevoke)] : []
      const allStaffRoleIds = k.roleGuildId
        ? [...new Set([...Object.values(k.boosterRoleIds), k.csRoleId, ...k.extraStaffRoleIds].filter(Boolean))]
        : []
      if (!deleteChannelIds.length && !revokeRoleIds.length && !allStaffRoleIds.length) return

      insertTask({
        kind: 'staff_disable',
        subjectId: newStaff.id,
        subjectName: newStaff.name || newStaff.id,
        kookUserId: oldKookId,
        guildId: k.roleGuildId || '',
        summary: (disabled ? '停用员工' : '解除原账号绑定') + '：收回派单频道权限与员工身份组',
        payload: {
          grantRoleIds: [],
          revokeRoleIds,
          allStaffRoleIds,
          deleteChannelIds,
          dm: null,
        },
        at,
      })
    }

    if (newStaff.status !== 'active' || !/^\d{1,20}$/.test(kookId)) return
    if (oldStaff && operatorId === newStaff.id) return

    // (b) 在职打手等级变更：同步新旧等级身份组；仅晋升时发升级贺卡，降级不发
    if (
      newStaff.role === 'booster'
      && oldStaff?.status === 'active'
      && oldStaff?.role === 'booster'
      && oldKookId === kookId
    ) {
      const oldRank = boosterProfile(oldStaff).rank
      const newRank = boosterProfile(newStaff).rank
      if (oldRank === newRank) return

      const isUpgrade = Boolean(
        oldRank
        && newRank
        && BOOSTER_RANKS.includes(oldRank)
        && BOOSTER_RANKS.includes(newRank)
        && boosterRankOrder(newRank) < boosterRankOrder(oldRank),
      )
      const newRoleId = k.roleGuildId && newRank ? (k.boosterRoleIds[newRank] || '') : ''
      const oldRoleId = k.roleGuildId && oldRank ? (k.boosterRoleIds[oldRank] || '') : ''
      const grantRoleIds = newRoleId ? [newRoleId] : []
      const revokeRoleIds = oldRoleId && oldRoleId !== newRoleId ? [oldRoleId] : []
      const otherBoosterRoleIds = k.roleGuildId
        ? Object.entries(k.boosterRoleIds)
            .filter(([r, rid]) => r !== newRank && rid && rid !== newRoleId && rid !== oldRoleId)
            .map(([, rid]) => rid)
        : []
      const dm = newRoleId && isUpgrade && k.boosterCardEnabled
        ? {
            kind: 'booster',
            name: newStaff.name || '打手',
            shopName: s.shopName,
            rank: newRank,
            oldRank,
            roleId: newRoleId,
            template: k.boosterCardContent,
            image: k.boosterCardImage,
          }
        : null
      if (!grantRoleIds.length && !revokeRoleIds.length && !dm) return

      const summary = isUpgrade
        ? `打手晋升：${oldRank} → ${newRank}`
        : `打手调级：${oldRank || '未定级'} → ${newRank || '未定级'}${oldRank && newRank ? '（降级不发贺卡）' : ''}`

      insertTask({
        kind: 'booster_rank',
        subjectId: newStaff.id,
        subjectName: newStaff.name || newStaff.id,
        kookUserId: kookId,
        guildId: k.roleGuildId || '',
        summary,
        payload: {
          oldRank,
          newRank,
          isUpgrade,
          grantRoleIds,
          revokeRoleIds,
          otherBoosterRoleIds,
          deleteChannelIds: [],
          dm,
        },
        at,
      })
      return
    }

    // (c) 在职员工重新启用、转岗或新绑定 KOOK 账号：同步当前在职角色身份组（不发晋升贺卡）
    if (!k.roleGuildId) return
    const reenabled = oldStaff?.status === 'disabled'
    const transferred = oldStaff?.status === 'active' && oldStaff.role !== newStaff.role
    const newlyBound = oldKookId !== kookId
    if (!reenabled && !transferred && !newlyBound) return

    const expectedRoleId = newStaff.role === 'booster'
      ? (k.boosterRoleIds[boosterProfile(newStaff).rank] || '')
      : newStaff.role === 'cs'
        ? (k.csRoleId || '')
        : ''
    let prevRoleId = ''
    if (transferred && oldKookId === kookId) {
      prevRoleId = oldStaff.role === 'booster'
        ? (k.boosterRoleIds[boosterProfile(oldStaff).rank] || '')
        : oldStaff.role === 'cs'
          ? (k.csRoleId || '')
          : ''
    }
    const grantRoleIds = expectedRoleId ? [expectedRoleId] : []
    const revokeRoleIds = prevRoleId && prevRoleId !== expectedRoleId ? [prevRoleId] : []
    if (!grantRoleIds.length && !revokeRoleIds.length) return

    const summary = reenabled
      ? '重新启用员工：授予在职身份组'
      : transferred
        ? '员工转岗：同步身份组'
        : '绑定 KOOK 账号：授予在职身份组'

    insertTask({
      kind: 'staff_role',
      subjectId: newStaff.id,
      subjectName: newStaff.name || newStaff.id,
      kookUserId: kookId,
      guildId: k.roleGuildId,
      summary,
      payload: {
        grantRoleIds,
        revokeRoleIds,
        deleteChannelIds: [],
        dm: null,
      },
      at,
    })
  }

  async function roleNamesOf(guildId) {
    if (!guildId) return new Map()
    const cached = roleNameCache.get(guildId)
    if (cached && now() - cached.at < 10 * 60e3) return cached.roles
    try {
      const view = await call.get('/guild/view', { guild_id: guildId })
      const roles = new Map((view?.roles || []).map((r) => [String(r.role_id), String(r.name || '')]))
      roleNameCache.set(guildId, { at: now(), roles })
      return roles
    } catch {
      return cached?.roles || new Map()
    }
  }

  function saveProgress(id, progress) {
    sql.prepare('UPDATE kook_role_tasks SET progress=? WHERE id=?').run(JSON.stringify(progress), id)
  }

  function settleTask(row, status, error = '', attempts = row.attempts + 1) {
    sql.prepare('UPDATE kook_role_tasks SET status=?,attempts=?,last_error=?,sent_at=? WHERE id=?')
      .run(status, attempts, error || null, status === 'sent' || status === 'blocked' ? now() : null, row.id)
  }

  // 队列中的身份、等级和配置仅为快照。每次重试及跨网络等待后的写操作前均核对当前状态。
  function checkTask(row, payload) {
    const settings = db.load('settings')
    const k = kookSettings(settings)
    if (!k.roleSyncEnabled) return { skip: '身份组同步已关闭' }
    if (!k.roleGuildId || k.roleGuildId !== row.guild_id) return { skip: '同步服务器已变更，请人工核对' }

    let expectedRole = ''
    let validRoles
    if (row.kind === 'vip_upgrade') {
      const customer = customerOf(row.subject_id)
      if (!customer || customer.id !== payload.customerId || customer.status !== 'active') {
        return { skip: '顾客已停用或归属已变更' }
      }
      if (row.kook_user_id && row.kook_user_id !== customer.kook_id) return { skip: '顾客的 KOOK 绑定已变更' }
      const spend = settledSpend(row.subject_id, payload.orderId)
      if (!spend.includesOrder || vipLevelOf(spend.total, settings.vipThresholds, customer.vip_floor) !== payload.newLevel) {
        return { skip: '订单已失效或顾客当前 VIP 等级已变更' }
      }
      expectedRole = k.vipRoleIds[payload.newLevel]
      if (!expectedRole) return { skip: '未配置该等级的 VIP 身份组，保留原身份组且不发贺卡' }
      validRoles = Object.values(k.vipRoleIds)
      // user_id、kook_id 均有唯一约束。未绑定时仅允许管理员补填后重试，绝不搜索同名成员。
      if (!/^[1-9]\d{0,19}$/.test(customer.kook_id || '')) {
        return { failed: '请在顾客管理中核对并补填 KOOK 用户 ID 后重试' }
      }
      if (!row.kook_user_id) {
        row.kook_user_id = customer.kook_id
        sql.prepare('UPDATE kook_role_tasks SET kook_user_id=? WHERE id=?').run(row.kook_user_id, row.id)
      }
    } else {
      if (!/^[1-9]\d{0,19}$/.test(row.kook_user_id)) return { skip: '员工 KOOK 用户 ID 无效' }
      const owner = sql.prepare("SELECT id,role,rank FROM v_staff WHERE kook_id=? AND status='active'").get(row.kook_user_id)
      validRoles = [...Object.values(k.boosterRoleIds), k.csRoleId, ...k.extraStaffRoleIds]
      if (row.kind === 'staff_disable') {
        if (owner) return { skip: '该 KOOK 账号已绑定在职员工，取消原撤权任务' }
        if (payload.deleteChannelIds?.some((id) => ![k.csChannelId, k.boosterChannelId].includes(id))) {
          return { skip: '派单频道已变更，请人工核对原账号权限' }
        }
      } else {
        if (!owner || owner.id !== row.subject_id) return { skip: '员工已停用或 KOOK 绑定已变更' }
        if (row.kind === 'booster_rank' && (owner.role !== 'booster' || owner.rank !== payload.newRank)) {
          return { skip: '员工岗位或打手等级已变更' }
        }
        // 先停用再启用，或者降级后又恢复原等级时，状态相同也不能重播更早的晋升贺卡。
        const newer = sql.prepare(`SELECT 1 FROM kook_role_tasks WHERE id>? AND subject_id=? AND kook_user_id=?
          AND kind<>'vip_upgrade' LIMIT 1`).get(row.id, row.subject_id, row.kook_user_id)
        if (newer) return { skip: '该员工已有更新的身份组任务' }
        if (owner.role === 'booster') expectedRole = k.boosterRoleIds[owner.rank] || ''
        if (owner.role === 'cs') expectedRole = k.csRoleId
      }
    }
    const grants = payload.grantRoleIds || []
    const revoked = [
      ...(payload.revokeRoleIds || []), ...(payload.otherVipRoleIds || []),
      ...(payload.otherBoosterRoleIds || []), ...(payload.allStaffRoleIds || []),
    ]
    const matches = expectedRole ? grants.length === 1 && grants[0] === expectedRole : !grants.length
    if (!matches || revoked.some((id) => !validRoles.includes(id))) {
      return { skip: '身份组映射或岗位已变更，请人工核对' }
    }
    return { k }
  }

  async function renderDmContent(dm, guildId) {
    let roleName = ''
    if (dm.roleId && guildId) {
      const names = await roleNamesOf(guildId)
      roleName = names.get(String(dm.roleId)) || ''
    }
    if (dm.kind === 'vip') {
      return vipUpgradeCard({
        template: dm.template,
        image: dm.image,
        name: dm.name,
        shopName: dm.shopName,
        levelNum: dm.levelNum,
        oldLevelNum: dm.oldLevelNum,
        roleName,
      })
    }
    return boosterUpgradeCard({
      template: dm.template,
      image: dm.image,
      name: dm.name,
      shopName: dm.shopName,
      rank: dm.rank,
      oldRank: dm.oldRank,
      roleName,
    })
  }

  async function deliverTask(row) {
    const payload = JSON.parse(row.payload || '{}')
    const rawProgress = JSON.parse(row.progress || '{}')
    const progress = {
      channelsDeleted: Array.isArray(rawProgress.channelsDeleted) ? [...rawProgress.channelsDeleted] : [],
      granted: Array.isArray(rawProgress.granted) ? [...rawProgress.granted] : [],
      revoked: Array.isArray(rawProgress.revoked) ? [...rawProgress.revoked] : [],
      dm: rawProgress.dm || '',
    }
    const attempts = Number(row.attempts) + 1
    const guildId = String(row.guild_id || '').trim()

    function currentSettings() {
      const { k, skip, failed } = checkTask(row, payload)
      if (failed) state.lastError = failed
      if (!k) settleTask(row, failed ? 'failed' : 'skipped', failed || skip, attempts)
      return k
    }

    try {
      if (!currentSettings()) return
      const kookUserId = row.kook_user_id
      const grantSet = new Set((payload.grantRoleIds || []).map(String).filter(Boolean))
      const revokeSet = new Set((payload.revokeRoleIds || []).map(String).filter((rid) => rid && !grantSet.has(rid)))
      let memberReadError

      // 查询成员当前持有的身份组：停用员工时一并清理其他已配置员工组；升 VIP/打手调级时一并清理残留旧等级组。
      if (
        guildId
        && (grantSet.size || payload.allStaffRoleIds?.length || payload.otherVipRoleIds?.length || payload.otherBoosterRoleIds?.length)
      ) {
        const userView = await call.get('/user/view', { user_id: kookUserId, guild_id: guildId }).catch((err) => {
          if (grantSet.size || isTokenAuthError(err) || err?.retryAt != null) throw err
          // 读取成员失败也先撤销已知权限。剩余身份组必须在重试中核对，不记为全部成功。
          memberReadError = err
          return null
        })
        if (!memberReadError && String(userView?.id) !== kookUserId) {
          settleTask(row, 'skipped', 'KOOK 返回的成员 ID 与绑定不符，请人工核对', attempts)
          return
        }
        if (userView?.bot === true) {
          settleTask(row, 'skipped', '跳过机器人账号', attempts)
          return
        }
        if (Array.isArray(userView?.roles)) {
          const held = new Set(userView.roles.map(String))
          if (progress.granted.some((id) => !held.has(id))) {
            settleTask(row, 'skipped', '此前授予的身份组已被移除，取消后续操作', attempts)
            return
          }
          const watchList = [
            ...(payload.allStaffRoleIds || []),
            ...(payload.otherVipRoleIds || []),
            ...(payload.otherBoosterRoleIds || []),
          ]
          for (const rid of watchList) {
            const sRid = String(rid)
            if (sRid && held.has(sRid) && !grantSet.has(sRid)) revokeSet.add(sRid)
          }
        }
      }

      // 1) 移除内部派单频道个人权限覆盖（channel-role/delete）
      for (const channelId of (payload.deleteChannelIds || []).map(String).filter(Boolean)) {
        if (progress.channelsDeleted.includes(channelId)) continue
        if (!currentSettings()) return
        try {
          await call('/channel-role/delete', { channel_id: channelId, type: 'user_id', value: kookUserId })
        } catch (err) {
          if (!isBenignChannelDeleteError(err)) {
            if (isPermOrHierarchyError(err)) {
              const msg = '机器人缺少「频道管理」或「管理角色权限」，无法移除派单频道个人权限'
              state.lastError = msg
              settleTask(row, 'failed', msg, attempts)
              return
            }
            throw err
          }
        }
        progress.channelsDeleted.push(channelId)
        channelCache.clear()
        saveProgress(row.id, progress)
      }

      // 2) 授予新身份组（guild-role/grant）
      if (guildId) {
        for (const roleId of grantSet) {
          if (progress.granted.includes(roleId)) continue
          if (!currentSettings()) return
          try {
            await call('/guild-role/grant', { guild_id: guildId, user_id: kookUserId, role_id: Number(roleId) })
          } catch (err) {
            if (!isBenignRoleGrantError(err)) {
              if (isPermOrHierarchyError(err)) {
                const msg = '机器人缺少「管理角色权限」或角色顺位低于目标身份组，请在 KOOK 服务器角色列表中把机器人角色拖到目标身份组上方'
                state.lastError = msg
                settleTask(row, 'failed', msg, attempts)
                return
              }
              throw err
            }
          }
          progress.granted.push(roleId)
          channelCache.clear()
          saveProgress(row.id, progress)
        }

        // 3) 移除旧身份组 / 员工身份组（guild-role/revoke）
        for (const roleId of revokeSet) {
          if (progress.revoked.includes(roleId)) continue
          if (!currentSettings()) return
          try {
            await call('/guild-role/revoke', { guild_id: guildId, user_id: kookUserId, role_id: Number(roleId) })
          } catch (err) {
            if (!isBenignRoleRevokeError(err)) {
              if (isPermOrHierarchyError(err)) {
                const msg = '机器人缺少「管理角色权限」或角色顺位低于待移除身份组，请在 KOOK 服务器角色列表中把机器人角色拖到该身份组上方'
                state.lastError = msg
                settleTask(row, 'failed', msg, attempts)
                return
              }
              throw err
            }
          }
          progress.revoked.push(roleId)
          channelCache.clear()
          saveProgress(row.id, progress)
        }
      }

      if (memberReadError) throw memberReadError

      // 4) 发送私信升级贺卡（direct-message/create）
      if (payload.dm && !progress.dm) {
        const k = currentSettings()
        if (!k) return
        const dm = payload.dm
        const enabled = dm.kind === 'vip' ? 'vipCardEnabled' : 'boosterCardEnabled'
        const content = k[enabled] && progress.granted.includes(dm.roleId)
          ? await renderDmContent(dm, guildId) : ''
        const latest = currentSettings()
        if (!latest) return
        if (content && latest[enabled]) {
          try {
            await call('/direct-message/create', { type: 10, target_id: kookUserId, content })
            progress.dm = 'sent'
            saveProgress(row.id, progress)
          } catch (err) {
            if (isDmBlockedError(err)) {
              progress.dm = 'blocked'
              saveProgress(row.id, progress)
              const msg = '身份组已同步，但对方拒收机器人私信'
              state.lastError = msg
              settleTask(row, 'blocked', msg, attempts)
              return
            }
            throw err
          }
        } else {
          progress.dm = 'skipped'
          saveProgress(row.id, progress)
        }
      }

      settleTask(row, 'sent', '', attempts)
    } catch (error) {
      state.lastError = error.message
      if (isTokenAuthError(error)) {
        onPause(error.message)
        sql.prepare('UPDATE kook_role_tasks SET last_error=? WHERE id=?').run(error.message, row.id)
        return
      }
      if (isClientBusinessError(error) || attempts >= ROLE_MAX_ATTEMPTS) {
        settleTask(row, 'failed', error.message, attempts)
        return
      }
      if (error?.name === 'KookError') {
        const nextAt = error.retryAt ?? now() + BACKOFF[attempts - 1]
        sql.prepare('UPDATE kook_role_tasks SET attempts=?,next_at=?,last_error=? WHERE id=?')
          .run(attempts, nextAt, error.message, row.id)
        return
      }
      log.error('KOOK 身份权限同步异常', error.message)
      settleTask(row, 'failed', '内部错误：' + error.message, attempts)
    }
  }

  async function drainBatch(isPaused) {
    if (!call || isPaused()) return false
    const rows = sql.prepare("SELECT * FROM kook_role_tasks WHERE status='queued' AND next_at<=? ORDER BY id LIMIT ?")
      .all(now(), BATCH)
    for (const row of rows) {
      if (isPaused()) break
      await deliverTask(row)
    }
    return rows.length === BATCH
  }

  async function sendTestCard(kind, userId) {
    const at = now()
    try {
      const s = db.load('settings')
      const k = kookSettings(s)
      const guildId = k.roleGuildId || k.guildId || ''
      let content = ''
      if (kind === 'booster') {
        const roleId = k.boosterRoleIds['魔王'] || Object.values(k.boosterRoleIds).find(Boolean) || ''
        content = await renderDmContent({
          kind: 'booster',
          name: '示例打手',
          shopName: s.shopName,
          rank: '魔王',
          oldRank: 'PRO',
          roleId,
          template: k.boosterCardContent,
          image: k.boosterCardImage,
        }, guildId)
      } else {
        const roleId = k.vipRoleIds[3] || Object.values(k.vipRoleIds).find(Boolean) || ''
        content = await renderDmContent({
          kind: 'vip',
          name: '示例老板',
          shopName: s.shopName,
          levelNum: 3,
          oldLevelNum: 2,
          roleId,
          template: k.vipCardContent,
          image: k.vipCardImage,
        }, guildId)
      }
      if (!content) throw new Error('请先填写升级贺卡文案或配图链接')
      await call('/direct-message/create', { type: 10, target_id: userId, content })
      state.lastTest = { at, ok: true, kind, message: `已发送${kind === 'booster' ? '打手晋升' : 'VIP 升级'}测试贺卡` }
    } catch (error) {
      state.lastTest = { at, ok: false, kind, message: error.message }
    }
  }

  function status() {
    const k = kookSettings(db.load('settings'))
    const counts = sql.prepare(
      "SELECT sum(status='queued') AS queued, sum(status='sent') AS sent, sum(status='blocked') AS blocked, sum(status='skipped') AS skipped, sum(status='failed') AS failed FROM kook_role_tasks",
    ).get()
    const last = sql.prepare(
      "SELECT last_error FROM kook_role_tasks WHERE status IN ('blocked','failed') AND last_error IS NOT NULL ORDER BY id DESC LIMIT 1",
    ).get()
    return {
      enabled: k.roleSyncEnabled,
      queued: Number(counts?.queued || 0),
      sent: Number(counts?.sent || 0),
      blocked: Number(counts?.blocked || 0),
      skipped: Number(counts?.skipped || 0),
      failed: Number(counts?.failed || 0),
      lastError: state.lastError || last?.last_error || '',
      lastTest: state.lastTest,
    }
  }

  function retry() {
    state.lastError = ''
    return sql.prepare(
      "UPDATE kook_role_tasks SET status='queued',attempts=0,next_at=? WHERE status IN ('queued','failed')",
    ).run(now()).changes
  }

  function suppressSync(fn) {
    const prev = suppressed
    suppressed = true
    try {
      return fn()
    } finally {
      suppressed = prev
    }
  }

  return {
    onOrderWrite,
    onStaffWrite,
    drainBatch,
    sendTestCard,
    status,
    retry,
    suppressSync,
  }
}

export function validateTestCardInput({ kind, userId, settings }) {
  if (kind !== 'vip' && kind !== 'booster') fail(400, '请选择要测试的贺卡类型')
  if (!/^\d{1,20}$/.test(userId || '')) fail(400, '请先绑定你的 KOOK 账号，或输入要接收测试贺卡的 KOOK 用户 ID')
  const text = kind === 'booster' ? settings.boosterCardContent : settings.vipCardContent
  const img = kind === 'booster' ? settings.boosterCardImage : settings.vipCardImage
  if (!String(text || '').trim() && !String(img || '').trim()) fail(400, '请先填写升级贺卡文案或配图链接')
}
