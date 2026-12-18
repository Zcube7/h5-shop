// 员工账号与登录：管理员 / 客服 / 打手。
// 密码加盐哈希（纯 JS 的 SHA-256），接口永远不返回盐和哈希。每个请求都重新读员工记录：停用了立刻失效，角色以记录为准。
import { ERR } from '../api/errors.js'
import { ROLE, ROLE_TEXT } from '../constants/staff.js'
import { FAMILY_SIZES, VIP_NAMES } from '../constants/vip.js'
import { sha256 } from './sha256.js'
import { boosterProfile, readBoosterInput, staffAvatars } from './boosterProfiles.js'
import { matchKookProfile } from '../utils/kookProfile.js'
import { fixedFamilyIds } from './vipFamily.js'
import { dispatchPartners, dropPartnerLinks } from './partners.js'
import { clearApplications } from './hall.js'
import { EMPTY_PERF, staffPerformance, summarizeByUser, vipLevelOf } from './stats.js'
import { EMPTY_LEDGER, loadStaffLedgers } from './withdrawals.js'
import { formatPrice, formatTime } from '../utils/format.js'
import { ALNUM, DAY, fail, inRange, nextId, textLen, toCsv, toInt, trimStr } from './util.js'

export const SESSION_MS = 7 * DAY
const SESSIONS_PER_STAFF = 10
const ALL = ['admin', 'cs', 'booster']

export const PUBLIC_ADMIN_ROUTES = new Set(['POST /admin/login'])

// 没写在这里的后台接口默认只有管理员能用（admin.js、work.js 各自还有一份）
export const STAFF_ROUTE_ROLES = {
  'POST /admin/logout': ALL,
  'GET /admin/me': ALL,
  'POST /admin/me/password': ALL,
  'POST /admin/me/status': ['booster'],
  'POST /admin/me/profile': ['booster'],
  'GET /admin/games': ALL,
  'GET /admin/staff/list': ['admin', 'cs'],
  'POST /admin/staff/booster': ['admin', 'cs'],
}

export const hashPassword = (salt, password) => sha256(`${salt}:${password}`)

/** 新员工记录（演示数据也用它） */
export function makeStaff(fields, password, randStr) {
  const salt = randStr(16, ALNUM)
  return {
    id: '',
    username: '',
    name: '',
    role: ROLE.BOOSTER,
    status: 'active', // active | disabled
    employeeNo: '', // 工号：可改可清空，只用于展示和检索，关联一律用 id
    phone: '', // 员工内部手机号：管理员与客服可见，买家不可见
    internalNote: '', // 内部备注：只有管理员能看到和修改
    contact: '', // 客服：买家看到的联系方式
    games: [], // 打手擅长的玩法（末级分类编号）
    maxActive: 3, // 打手：同时接单上限
    online: false, // 打手：接单中 / 休息
    createdAt: 0,
    lastLoginAt: null,
    ...fields,
    salt,
    // 仅为选人页创建资料时，不自动开通后台登录。
    passwordHash: password == null ? null : hashPassword(salt, password),
  }
}

// 对外可见的员工字段（白名单）。盐、哈希、内部备注、打手资料和归档都不在其中，新增字段要显式加进来。
const PUBLIC_FIELDS = ['id', 'username', 'name', 'role', 'status', 'contact', 'kookId', 'games', 'maxActive', 'online',
  'createdAt', 'lastLoginAt', 'mustChangePassword']
export function staffPublic(st) {
  const out = { employeeNo: st.employeeNo || '' }
  for (const key of PUBLIC_FIELDS) if (st[key] !== undefined) out[key] = st[key]
  return out
}

/** 工号：去掉首尾空白后统一大写，保留前导零；空串表示不设工号。 */
export function readEmployeeNo(value) {
  const no = trimStr(value).toUpperCase()
  if (no && !/^[A-Z0-9-]{1,16}$/.test(no)) fail(ERR.BAD_REQUEST, '工号用 1 ~ 16 位字母、数字或短横线')
  return no
}

/** 员工内部手机号：留空或 11 位大陆手机号，不暴露给买家端。 */
export function readStaffPhone(value) {
  const phone = trimStr(value)
  if (phone && !/^1[3-9]\d{9}$/.test(phone)) fail(ERR.BAD_REQUEST, '请填写有效的 11 位手机号，或留空')
  return phone
}

// 始终用同一个员工编号关联选人、预约、派单和会员小窝。
export function boosterInfo(st, profiles) {
  const { id, name, games, online } = st
  return { id, name, games, online, ...boosterProfile(st, profiles) }
}

// 预约和抢单仍只判断 online。下班标记保存在员工 extra 中，仅供本人的工作台区分休息和下班。
function setShift(st, shift) {
  st.online = shift === 'on'
  if (shift === 'off') st.offDuty = true
  else delete st.offDuty
}

/** 校验登录令牌，返回当前员工。令牌过期、员工被停用或删除都算没登录 */
export function checkAdmin(ctx, token) {
  const t = ctx.now()
  const s = token ? ctx.load('adminSessions').find((x) => x.token === token && x.expireAt > t) : null
  const me = s ? ctx.load('staff').find((x) => x.id === s.staffId) : null
  if (!me || me.status !== 'active') fail(ERR.UNAUTHORIZED, '登录已过期，请重新登录')
  return me
}

/** 固定玩法不随商品上下架或删除而改变，保证打手专长和派单记录一直能对上。 */
export function gameCategories(ctx) {
  return ctx.load('categories').map((c) => ({ id: c.id, name: c.label || c.name }))
}

function readGames(v, ctx) {
  const valid = new Set(gameCategories(ctx).map((c) => c.id))
  const list = [...new Set((Array.isArray(v) ? v : []).map(String))]
  if (list.some((id) => !valid.has(id))) fail(ERR.BAD_REQUEST, '请选择有效的玩法')
  return list
}

function readPassword(p, what = '密码') {
  const s = String(p ?? '')
  if (s.length < 6 || s.length > 32) fail(ERR.BAD_REQUEST, `${what}需要 6 ~ 32 位`)
  if (/\s/.test(s)) fail(ERR.BAD_REQUEST, `${what}不能有空格`)
  return s
}

// 只保存核实过的月日。没有出生年份，允许 2 月 29 日。
function validBirthday(value) {
  if (value === '') return true
  if (typeof value !== 'string' || !/^\d{2}-\d{2}$/.test(value)) return false
  const [month, day] = value.split('-').map(Number)
  return month >= 1 && month <= 12 && day >= 1 && day <= new Date(Date.UTC(2000, month, 0)).getUTCDate()
}

function findMember(users, id) {
  const user = users.find((u) => u.id === id)
  if (!user) fail(ERR.NOT_FOUND, '用户不存在')
  return user
}

const perksOf = (user) => ({ id: user.id, birthday: user.birthday || '', familyIds: user.familyIds || [] })

/** 清掉某个员工的登录（keepToken 留着当前这个） */
function dropSessions(ctx, staffId, keepToken = '') {
  if (ctx.real) return ctx.revokeStaff(staffId)
  ctx.save(
    'adminSessions',
    ctx.load('adminSessions').filter((s) => s.staffId !== staffId || s.token === keepToken),
  )
}

export function staffRoutes(ctx, svc) {
  const { now } = ctx

  function removeBooster(id, me) {
    dropPartnerLinks(ctx, id)
    clearApplications(ctx, [id])
    return svc.returnOrdersOf(id, me)
  }

  function findStaff(list, id) {
    const st = list.find((x) => x.id === id)
    if (!st) fail(ERR.NOT_FOUND, '员工不存在')
    return st
  }

  const activeAdmins = (list) => list.filter((s) => s.role === 'admin' && s.status === 'active')

  const meView = (st) => ({
    ...staffPublic(st), ...staffAvatars(st, st.kookId && ctx.kookProfiles?.()),
    roleText: ROLE_TEXT[st.role], shopName: ctx.settings().shopName, serverNow: now(),
  })

  // 员工筛选：列表和导出共用。客服只能看到在职打手，且只能用打手相关的条件。
  function staffRows(d = {}, me) {
    const perf = staffPerformance(ctx.load('orders'), now() - 30 * DAY)
    const isAdmin = me.role === ROLE.ADMIN
    const visible = ctx.load('staff').filter((st) => isAdmin || (st.role === ROLE.BOOSTER && st.status === 'active'))
    const profiles = ctx.kookProfiles?.()
    const kw = trimStr(d.keyword).toLowerCase()
    const rows = visible.filter((st) => {
      const booster = st.role === ROLE.BOOSTER
      const active = (perf.get(st.id) || EMPTY_PERF).active
      if (isAdmin && d.role && st.role !== d.role) return false
      if (isAdmin && d.status && st.status !== d.status) return false
      if (isAdmin && ctx.real && d.kook && (d.kook === 'bound') !== !!st.kookId) return false
      if (d.game && !(booster && st.games.includes(d.game))) return false
      if (d.online && !(booster && st.online === (d.online === 'on'))) return false
      if (d.rank && !(booster && boosterProfile(st).rank === d.rank)) return false
      // 有空位：在职、能登录接单、手上单数小于上限。
      if (d.vacancy === '1' && !(booster && st.status === 'active' && (!ctx.real || st.passwordHash) && active < st.maxActive)) return false
      if (kw) {
        const fields = isAdmin ? [st.id, st.name, st.username, st.employeeNo, st.phone, st.kookId] : [st.name, st.phone]
        if (!fields.some((v) => String(v || '').toLowerCase().includes(kw))
            && !(isAdmin && st.kookId && matchKookProfile(profiles?.get(st.kookId), kw))) return false
      }
      return true
    })
    return { rows, perf, partners: dispatchPartners(ctx, visible), isAdmin, profiles }
  }

  function setPassword(st, password) {
    st.salt = ctx.randStr(16, ALNUM)
    st.passwordHash = hashPassword(st.salt, password)
  }

  // 调用方先确定可编辑的员工，再按相同规则校验资料。
  function boosterFields(d, existing) {
    const fields = readBoosterInput(d, existing)
    const games = readGames(d.games === undefined ? existing?.games : d.games, ctx)
    if (!games.length) fail(ERR.BAD_REQUEST, '请至少选择一个擅长专区')
    if (existing?.offDuty && fields.online) fields.offDuty = false
    return { ...fields, games }
  }

  return {
    'POST /admin/login': ({ username, password }) => {
      const list = ctx.load('staff')
      const st = list.find((s) => s.username === trimStr(username).toLowerCase())
      if (!st?.passwordHash || hashPassword(st.salt, String(password ?? '')) !== st.passwordHash) fail(ERR.BAD_REQUEST, '账号或密码错误')
      if (st.status !== 'active') fail(ERR.FORBIDDEN, '账号已停用，请联系管理员')
      const t = now()
      // 每人最多留最近 10 个登录（多人同时登录互不影响）
      const live = ctx.load('adminSessions').filter((s) => s.expireAt > t && s.staffId)
      const keep = new Set(
        live
          .filter((s) => s.staffId === st.id)
          .slice(-(SESSIONS_PER_STAFF - 1))
          .map((s) => s.token),
      )
      const sessions = live.filter((s) => s.staffId !== st.id || keep.has(s.token))
      // 重载演示服务时随机序列可能重复，不能把新登录关联到其他员工的存量会话。
      let token = ctx.randStr(32, ALNUM)
      while (live.some((s) => s.token === token)) token = sha256(token).slice(0, 32)
      sessions.push({ token, staffId: st.id, expireAt: t + SESSION_MS })
      ctx.save('adminSessions', sessions)
      st.lastLoginAt = t
      ctx.save('staff', list)
      return { token, expireAt: t + SESSION_MS, id: st.id, username: st.username, name: st.name, role: st.role }
    },

    'POST /admin/logout': (d, meta) => {
      ctx.save(
        'adminSessions',
        ctx.load('adminSessions').filter((s) => s.token !== meta.token),
      )
      return true
    },

    'GET /admin/me': (d, meta) => meView(meta.me),

    // 本人资料只按当前登录会话定位，不接受客户端指定员工编号。
    'POST /admin/me/profile': (d, { me }) => {
      if (Object.hasOwn(d, 'id')) fail(ERR.FORBIDDEN, '只能编辑自己的个人资料')
      const list = ctx.load('staff')
      const st = findStaff(list, me.id)
      Object.assign(st, boosterFields(d, st))
      ctx.save('staff', list)
      return boosterInfo(st, ctx.kookProfiles?.())
    },

    'POST /admin/me/password': ({ oldPassword, newPassword }, meta) => {
      const list = ctx.load('staff')
      const st = findStaff(list, meta.me.id)
      if (hashPassword(st.salt, String(oldPassword ?? '')) !== st.passwordHash) fail(ERR.BAD_REQUEST, '原密码不对')
      setPassword(st, readPassword(newPassword, '新密码'))
      ctx.save('staff', list)
      dropSessions(ctx, st.id, meta.token) // 别处的登录失效，当前这个保留
      return true
    },

    // 打手：接单状态、擅长游戏
    'POST /admin/me/status': ({ online, shift, games }, meta) => {
      const list = ctx.load('staff')
      const st = findStaff(list, meta.me.id)
      if (shift !== undefined) {
        if (online !== undefined || !['on', 'break', 'off'].includes(shift)) fail(ERR.BAD_REQUEST, '接单状态无效')
        setShift(st, shift)
      } else if (online !== undefined) {
        if (typeof online !== 'boolean') fail(ERR.BAD_REQUEST, '接单状态无效')
        setShift(st, online ? 'on' : 'break')
      }
      if (games !== undefined) st.games = readGames(games, ctx)
      ctx.save('staff', list)
      return meView(st)
    },

    'GET /admin/games': () => gameCategories(ctx),

    // 会员档案只允许管理员读写。按请求时的有效消费核对名额，忽略前端传入的等级。
    'GET /admin/users/perks': ({ id }) => perksOf(findMember(ctx.load('users'), id)),

    'POST /admin/users/perks': ({ id, birthday, familyIds }) => {
      const users = ctx.load('users')
      const user = findMember(users, id)
      if (!validBirthday(birthday)) fail(ERR.BAD_REQUEST, '请按 MM-DD 填写有效生日，或留空')
      if (!Array.isArray(familyIds)) fail(ERR.BAD_REQUEST, '小窝名单格式不正确')
      const ids = [...new Set(familyIds)]
      const fixed = fixedFamilyIds(user)
      if (fixed.some((member, i) => ids[i] !== member)) fail(ERR.STATE, '玩家已固定打手，请刷新后保留原名单')
      // 降级或成员停用后，仍可单独更新生日，不得借更新档案改写玩家已确认的成员。
      const unchanged = fixed.length && ids.length === user.familyIds.length && ids.every((member, i) => member === user.familyIds[i])
      const spent = summarizeByUser(ctx.load('orders')).get(id)?.spent || 0
      const level = vipLevelOf(spent, ctx.settings().vipThresholds, user.vipFloor)
      const limit = FAMILY_SIZES[level] || 0
      if (!unchanged && ids.length > Math.max(fixed.length, limit)) {
        fail(ERR.BAD_REQUEST, limit ? `${VIP_NAMES[level]} 的小窝最多可选 ${limit} 名打手` : '普通用户暂不能添加小窝打手')
      }
      const active = new Set(ctx.load('staff').filter((s) => s.role === ROLE.BOOSTER && s.status === 'active' && (!ctx.real || s.passwordHash)).map((s) => s.id))
      if (!unchanged && ids.slice(fixed.length).some((member) => !active.has(member))) fail(ERR.BAD_REQUEST, '小窝只能添加已启用的打手')
      Object.assign(user, { birthday, familyIds: ids })
      ctx.save('users', users)
      return perksOf(user)
    },

    // 客服只能读取已启用打手的展示资料、内部手机号、余额和接单信息。
    'GET /admin/staff/list': (d, meta) => {
      const games = new Map(gameCategories(ctx).map((c) => [c.id, c.name]))
      const { rows, perf, partners, isAdmin, profiles } = staffRows(d, meta.me)
      const ledgers = loadStaffLedgers(ctx)
      return rows.map((st) => {
        const p = perf.get(st.id) || EMPTY_PERF
        const gameNames = st.games.map((id) => games.get(id)).filter(Boolean)
        const partner = partners.get(st.id) || null
        const ledger = ledgers.get(st.id) || EMPTY_LEDGER
        const phone = st.phone || ''
        if (!isAdmin) {
          return {
            ...boosterInfo(st, profiles), role: st.role, status: st.status, phone, ledger, gameNames, partner,
            ...(ctx.real ? { hasLogin: !!st.passwordHash } : {}),
            maxActive: st.maxActive, active: p.active, done30: p.done,
          }
        }
        const profile = st.role === ROLE.BOOSTER ? { ...boosterProfile(st, profiles), partner } : staffAvatars(st, profiles)
        const kookProfile = st.kookId && profiles?.get(st.kookId)
        return {
          ...staffPublic(st), ...profile, phone, ledger, hasLogin: !!st.passwordHash, internalNote: st.internalNote || '',
          ...(kookProfile && { kookProfile }), gameNames, active: p.active, perf30: { ...p },
        }
      })
    },

    // 导出与列表用同一套筛选。默认不含内部备注，勾选后才导出（日志记录是否含备注，不记内容）。
    'GET /admin/staff/export': (d, meta) => {
      const games = new Map(gameCategories(ctx).map((c) => [c.id, c.name]))
      const { rows, perf } = staffRows(d, meta.me)
      const withNote = d.withNote === '1'
      const header = ['工号', '姓名', '登录账号', '角色', '状态', 'KOOK', '擅长专区', '等级', '接单状态', '手上/上限',
        '近30天完成', '近30天收入', '近30天派单', '最近登录', ...(withNote ? ['内部备注'] : [])]
      const list = rows.map((st) => {
        const p = perf.get(st.id) || EMPTY_PERF
        const booster = st.role === ROLE.BOOSTER
        return [
          st.employeeNo || '', st.name, st.username, ROLE_TEXT[st.role], st.status === 'active' ? '在职' : '已停用',
          st.kookId ? '已绑定' : '未绑定', booster ? st.games.map((id) => games.get(id)).filter(Boolean).join('、') : '',
          booster ? boosterProfile(st).rank : '', booster ? (st.online ? '接单中' : '休息') : '',
          booster ? `${p.active}/${st.maxActive}` : '', booster ? p.done : '', booster ? formatPrice(p.income) : '',
          p.dispatches, st.lastLoginAt ? formatTime(st.lastLoginAt) : '', ...(withNote ? [st.internalNote || ''] : []),
        ]
      })
      return { filename: '员工.csv', text: toCsv(header, list), count: list.length }
    },

    'POST /admin/staff/note': ({ id, employeeNo, internalNote }) => {
      const list = ctx.load('staff')
      const st = findStaff(list, id)
      const no = readEmployeeNo(employeeNo)
      if (no && list.some((s) => s.id !== st.id && (s.employeeNo || '').toUpperCase() === no)) fail(ERR.STATE, '这个工号已经有人用了')
      const note = trimStr(internalNote)
      if (textLen(note) > 200) fail(ERR.BAD_REQUEST, '内部备注最多 200 个字')
      Object.assign(st, { employeeNo: no, internalNote: note })
      ctx.save('staff', list)
      return { id: st.id, employeeNo: no, internalNote: note }
    },

    // 客服与管理员共用此入口。与能设置账号、角色、密码的员工接口分开授权。
    'POST /admin/staff/booster': (d, { me }) => {
      const list = ctx.load('staff')
      const existing = d?.id == null ? null : findStaff(list, d.id)
      if (existing && (existing.role !== ROLE.BOOSTER || (me.role === ROLE.CS && existing.status !== 'active'))) {
        fail(ERR.FORBIDDEN, '无权编辑这份打手资料')
      }
      const hasPhone = d != null && typeof d === 'object' && Object.hasOwn(d, 'phone')
      const { phone, ...rest } = hasPhone ? d : { phone: undefined, ...(d || {}) }
      const validPhone = hasPhone ? readStaffPhone(phone) : undefined
      if (validPhone && list.some((s) => s.id !== existing?.id && s.phone === validPhone)) {
        fail(ERR.STATE, '这个手机号已经绑定其他员工了')
      }
      const fields = boosterFields(rest, existing)
      let st = existing
      if (!st) {
        const id = nextId(list, 's')
        let username = `booster_${id}`
        while (list.some((s) => s.username === username)) username += '_'
        st = makeStaff({ id, username, role: ROLE.BOOSTER, createdAt: now() }, null, ctx.randStr)
        list.push(st)
      }
      Object.assign(st, fields)
      if (hasPhone) st.phone = validPhone
      ctx.save('staff', list)
      return boosterInfo(st, ctx.kookProfiles?.())
    },

    'POST /admin/staff/save': (d, meta) => {
      const list = ctx.load('staff')
      const existing = d.id ? findStaff(list, d.id) : null
      const username = trimStr(d.username).toLowerCase()
      if (!/^[a-z0-9_]{3,20}$/.test(username)) fail(ERR.BAD_REQUEST, '账号用 3 ~ 20 位小写字母、数字或下划线')
      if (list.some((s) => s.username === username && s.id !== d.id)) fail(ERR.BAD_REQUEST, '这个账号已经有人用了')
      const name = trimStr(d.name)
      if (!name) fail(ERR.BAD_REQUEST, '请填写姓名')
      const maxName = ctx.real && d.role === ROLE.BOOSTER ? 20 : 8
      if (textLen(name) > maxName) fail(ERR.BAD_REQUEST, '姓名最多 ' + maxName + ' 个字')
      const role = d.role
      if (!ALL.includes(role)) fail(ERR.BAD_REQUEST, '请选择角色')
      const contact = trimStr(d.contact)
      if (textLen(contact) > 50) fail(ERR.BAD_REQUEST, '联系方式最多 50 个字')
      const hasPhone = d.phone !== undefined
      const phone = hasPhone ? readStaffPhone(d.phone) : existing?.phone || ''
      if (phone && list.some((s) => s.id !== d.id && s.phone === phone)) fail(ERR.STATE, '这个手机号已经绑定其他员工了')
      const maxActive = d.maxActive === undefined || d.maxActive === '' ? 3 : toInt(d.maxActive)
      if (!inRange(maxActive, 1, 20)) fail(ERR.BAD_REQUEST, '同时接单上限需在 1 ~ 20 之间')
      const games = role === 'booster' ? readGames(d.games, ctx) : []
      const leaving = existing?.role === ROLE.BOOSTER && role !== ROLE.BOOSTER
      let st = existing
      if (st) {
        if (st.id === meta.me.id && role !== st.role) fail(ERR.BAD_REQUEST, '不能修改自己的角色')
        if (st.role === 'admin' && role !== 'admin' && st.status === 'active' && activeAdmins(list).length <= 1) {
          fail(ERR.STATE, '至少要保留一个启用的管理员')
        }
        if (ctx.real && role !== st.role) {
          if (!st.passwordHash) fail(ERR.STATE, '请先开通员工登录')
          dropSessions(ctx, st.id)
        }
        if (role !== st.role) setShift(st, 'break')
        Object.assign(st, { username, name, role, contact, phone, games, maxActive })
      } else {
        st = makeStaff({ id: nextId(list, 's'), username, name, role, contact, phone, games, maxActive, createdAt: now() }, ctx.real ? null : readPassword(d.password), ctx.randStr)
        if (ctx.real) {
          st.passwordHash = ctx.hashPassword(d.password)
          st.mustChangePassword = true
        }
        list.push(st)
      }
      if (ctx.real && role === ROLE.BOOSTER && !st.profile) st.profile = { gender: '', rank: '', bio: '', avatar: '' }
      ctx.save('staff', list)
      if (leaving) removeBooster(st.id, meta.me)
      return staffPublic(st)
    },

    // 停用：登录马上失效；打手待接单、进行中的单退回待派单
    'POST /admin/staff/status': ({ id, status }, meta) => {
      if (status !== 'active' && status !== 'disabled') fail(ERR.BAD_REQUEST, '状态不对')
      const list = ctx.load('staff')
      const st = findStaff(list, id)
      if (status === 'disabled' && st.id === meta.me.id) fail(ERR.BAD_REQUEST, '不能停用自己')
      if (status === 'disabled' && st.role === 'admin' && st.status === 'active' && activeAdmins(list).length <= 1) {
        fail(ERR.STATE, '至少要保留一个启用的管理员')
      }
      st.status = status
      if (status === 'disabled') setShift(st, 'break')
      ctx.save('staff', list)
      let returned = 0
      if (status === 'disabled') {
        dropSessions(ctx, st.id)
        if (st.role === 'booster') returned = removeBooster(st.id, meta.me)
      }
      return { id: st.id, status: st.status, returned }
    },

    // KOOK 按钮按绑定的账号识别操作人，等同于登录后台，所以只允许管理员核对后绑定。
    'POST /admin/staff/kook': ({ id, kookId }) => {
      const value = kookId == null ? '' : String(kookId).trim()
      if (value && !/^\d{1,20}$/.test(value)) fail(ERR.BAD_REQUEST, 'KOOK 用户 ID 应为 1 ~ 20 位数字')
      const list = ctx.load('staff')
      const st = findStaff(list, id)
      const owner = value && list.find((s) => s.kookId === value && s.id !== st.id)
      if (owner) fail(ERR.STATE, `这个 KOOK 账号已绑定员工「${owner.name}」`)
      if (value) st.kookId = value
      else delete st.kookId
      ctx.save('staff', list)
      return { id: st.id, kookId: st.kookId || '' }
    },

    'POST /admin/staff/reset-password': ({ id, password }, meta) => {
      const list = ctx.load('staff')
      const st = findStaff(list, id)
      if (ctx.real) {
        if (st.id === meta.me.id) fail(ERR.BAD_REQUEST, '请在个人设置中修改自己的密码')
        st.passwordHash = ctx.hashPassword(password)
        st.mustChangePassword = true
      } else setPassword(st, readPassword(password, '新密码'))
      ctx.save('staff', list)
      dropSessions(ctx, st.id, st.id === meta.me.id ? meta.token : '')
      return true
    },
  }
}
