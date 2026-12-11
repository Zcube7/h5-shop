// 员工账号与登录：管理员 / 客服 / 打手。
// 密码加盐哈希（纯 JS 的 SHA-256），接口永远不返回盐和哈希。每个请求都重新读员工记录：停用了立刻失效，角色以记录为准。
import { ERR } from '../api/errors.js'
import { ROLE, ROLE_TEXT } from '../constants/staff.js'
import { sha256 } from './sha256.js'
import { EMPTY_PERF, staffPerformance } from './stats.js'
import { ALNUM, DAY, fail, inRange, nextId, textLen, toInt, trimStr } from './util.js'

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
  'GET /admin/games': ALL,
  'GET /admin/staff/list': ['admin', 'cs'],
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
    contact: '', // 客服：买家看到的联系方式
    games: [], // 打手：擅长的游戏（分类编号）
    maxActive: 3, // 打手：同时接单上限
    online: false, // 打手：接单中 / 休息
    createdAt: 0,
    lastLoginAt: null,
    ...fields,
    salt,
    passwordHash: hashPassword(salt, password),
  }
}

/** 给前端的员工信息：去掉盐和哈希 */
export function staffPublic(st) {
  const { salt, passwordHash, ...rest } = st
  return rest
}

/** 校验登录令牌，返回当前员工。令牌过期、员工被停用或删除都算没登录 */
export function checkAdmin(ctx, token) {
  const t = ctx.now()
  const s = token ? ctx.load('adminSessions').find((x) => x.token === token && x.expireAt > t) : null
  const me = s ? ctx.load('staff').find((x) => x.id === s.staffId) : null
  if (!me || me.status !== 'active') fail(ERR.UNAUTHORIZED, '登录已过期，请重新登录')
  return me
}

/** 擅长游戏能选的分类：有陪玩服务商品的分类 */
export function gameCategories(ctx) {
  const ids = new Set(
    ctx
      .load('goods')
      .filter((g) => !g.deleted && g.deliver.mode === 'service')
      .map((g) => g.categoryId),
  )
  return ctx
    .load('categories')
    .filter((c) => ids.has(c.id))
    .map((c) => ({ id: c.id, name: c.name }))
}

function readGames(v, ctx) {
  const valid = new Set(gameCategories(ctx).map((c) => c.id))
  const list = [...new Set((Array.isArray(v) ? v : []).map(String))]
  if (list.some((id) => !valid.has(id))) fail(ERR.BAD_REQUEST, '擅长游戏里有不存在的分类')
  if (list.length > 8) fail(ERR.BAD_REQUEST, '擅长游戏最多选 8 个')
  return list
}

function readPassword(p, what = '密码') {
  const s = String(p ?? '')
  if (s.length < 6 || s.length > 32) fail(ERR.BAD_REQUEST, `${what}需要 6 ~ 32 位`)
  if (/\s/.test(s)) fail(ERR.BAD_REQUEST, `${what}不能有空格`)
  return s
}

/** 清掉某个员工的登录（keepToken 留着当前这个） */
function dropSessions(ctx, staffId, keepToken = '') {
  ctx.save(
    'adminSessions',
    ctx.load('adminSessions').filter((s) => s.staffId !== staffId || s.token === keepToken),
  )
}

export function staffRoutes(ctx, svc) {
  const { now } = ctx

  function findStaff(list, id) {
    const st = list.find((x) => x.id === id)
    if (!st) fail(ERR.NOT_FOUND, '员工不存在')
    return st
  }

  const activeAdmins = (list) => list.filter((s) => s.role === 'admin' && s.status === 'active')

  const meView = (st) => ({ ...staffPublic(st), roleText: ROLE_TEXT[st.role], shopName: ctx.settings().shopName, serverNow: now() })

  function setPassword(st, password) {
    st.salt = ctx.randStr(16, ALNUM)
    st.passwordHash = hashPassword(st.salt, password)
  }

  return {
    'POST /admin/login': ({ username, password }) => {
      const list = ctx.load('staff')
      const st = list.find((s) => s.username === trimStr(username).toLowerCase())
      if (!st || hashPassword(st.salt, String(password ?? '')) !== st.passwordHash) fail(ERR.BAD_REQUEST, '账号或密码错误')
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
      const token = ctx.randStr(32, ALNUM)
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
    'POST /admin/me/status': ({ online, games }, meta) => {
      const list = ctx.load('staff')
      const st = findStaff(list, meta.me.id)
      if (online !== undefined) st.online = !!online
      if (games !== undefined) st.games = readGames(games, ctx)
      ctx.save('staff', list)
      return meView(st)
    },

    'GET /admin/games': () => gameCategories(ctx),

    // 管理员：全部员工 + 近 30 天业绩；客服：只拿启用的打手的公开信息（派单用）
    'GET /admin/staff/list': ({ role }, meta) => {
      const perf = staffPerformance(ctx.load('orders'), now() - 30 * DAY)
      const games = new Map(gameCategories(ctx).map((c) => [c.id, c.name]))
      const rows = ctx.load('staff').map((st) => {
        const p = perf.get(st.id) || EMPTY_PERF
        return { ...staffPublic(st), gameNames: st.games.map((id) => games.get(id)).filter(Boolean), active: p.active, perf30: { ...p } }
      })
      if (meta.me.role !== 'admin') {
        return rows
          .filter((r) => r.role === 'booster' && r.status === 'active')
          .map((r) => ({
            id: r.id,
            name: r.name,
            role: r.role,
            status: r.status,
            games: r.games,
            gameNames: r.gameNames,
            online: r.online,
            maxActive: r.maxActive,
            active: r.active,
            done30: r.perf30.done,
          }))
      }
      return role ? rows.filter((r) => r.role === role) : rows
    },

    'POST /admin/staff/save': (d, meta) => {
      const list = ctx.load('staff')
      const existing = d.id ? findStaff(list, d.id) : null
      const username = trimStr(d.username).toLowerCase()
      if (!/^[a-z0-9_]{3,20}$/.test(username)) fail(ERR.BAD_REQUEST, '账号用 3 ~ 20 位小写字母、数字或下划线')
      if (list.some((s) => s.username === username && s.id !== d.id)) fail(ERR.BAD_REQUEST, '这个账号已经有人用了')
      const name = trimStr(d.name)
      if (!name) fail(ERR.BAD_REQUEST, '请填写姓名')
      if (textLen(name) > 8) fail(ERR.BAD_REQUEST, '姓名最多 8 个字')
      const role = d.role
      if (!ROLE_TEXT[role]) fail(ERR.BAD_REQUEST, '请选择角色')
      const contact = trimStr(d.contact)
      if (textLen(contact) > 50) fail(ERR.BAD_REQUEST, '联系方式最多 50 个字')
      const maxActive = d.maxActive === undefined || d.maxActive === '' ? 3 : toInt(d.maxActive)
      if (!inRange(maxActive, 1, 20)) fail(ERR.BAD_REQUEST, '同时接单上限需在 1 ~ 20 之间')
      const games = role === 'booster' ? readGames(d.games, ctx) : []
      let st = existing
      if (st) {
        if (st.id === meta.me.id && role !== st.role) fail(ERR.BAD_REQUEST, '不能修改自己的角色')
        if (st.role === 'admin' && role !== 'admin' && st.status === 'active' && activeAdmins(list).length <= 1) {
          fail(ERR.STATE, '至少要保留一个启用的管理员')
        }
        Object.assign(st, { username, name, role, contact, games, maxActive })
      } else {
        st = makeStaff({ id: nextId(list, 's'), username, name, role, contact, games, maxActive, createdAt: now() }, readPassword(d.password), ctx.randStr)
        list.push(st)
      }
      ctx.save('staff', list)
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
      if (status === 'disabled') st.online = false
      ctx.save('staff', list)
      let returned = 0
      if (status === 'disabled') {
        dropSessions(ctx, st.id)
        if (st.role === 'booster') returned = svc.returnOrdersOf(st.id, meta.me)
      }
      return { id: st.id, status: st.status, returned }
    },

    'POST /admin/staff/reset-password': ({ id, password }, meta) => {
      const list = ctx.load('staff')
      const st = findStaff(list, id)
      setPassword(st, readPassword(password, '新密码'))
      ctx.save('staff', list)
      dropSessions(ctx, st.id, st.id === meta.me.id ? meta.token : '')
      return true
    },
  }
}
