// 微信小程序通道：微信身份、登录令牌、绑定和开关。业务接口仍是原有的买家、打手接口，这里只回答「这个微信是谁」。
// AppID 和密钥只从环境变量或数据目录下的 wechat.json 读取，不写入数据库、设置、备份或日志。
import { randomBytes } from 'node:crypto'
import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { ApiError } from '../src/api/errors.js'
import { SESSION_MS } from '../src/mock/staff.js'
import { fail, trimStr } from '../src/mock/util.js'
import { checkCredential } from './audit.mjs'
import { valid } from './auth.mjs'
import { digest } from './media.mjs'
import { userFromRow } from './people.mjs'

const TOKEN = /^mp\.[0-9a-f]{64}$/
const MAX_SESSIONS = 3 // 同一个微信可能同时在手机和电脑上打开小程序
const MAX_PENDING = 8 // 同时向微信换取身份的请求数上限
export const MP_CLOSED = { buyer: '小程序顾客端暂未开放', staff: '小程序打手端暂未开放' }

/** 读取 AppID 和密钥。都没填时返回空对象，小程序通道不启用；格式不对时返回 { error }。 */
export function readConfig(root, env = process.env) {
  let appid = env.SHOP_WECHAT_APPID
  let secret = env.SHOP_WECHAT_SECRET
  const file = join(root, 'wechat.json')
  if (appid == null && secret == null && existsSync(file)) {
    try {
      ({ appid, secret } = JSON.parse(readFileSync(file, 'utf8')))
    } catch {
      return { error: 'wechat.json 不是有效的 JSON' }
    }
  }
  appid = trimStr(appid)
  secret = trimStr(secret)
  if (!appid && !secret) return {}
  if (!/^wx[0-9a-zA-Z]{16}$/.test(appid) || !/^[0-9a-zA-Z]{32}$/.test(secret)) return { error: '小程序 AppID 或密钥格式不正确，请重新复制' }
  return { appid, secret }
}

// 密钥按微信的接口要求放在查询串里，所以这个地址不能进日志和报错信息。
function codeToSession({ appid, secret }, fetch) {
  return async (code) => {
    const query = new URLSearchParams({ appid, secret, js_code: code, grant_type: 'authorization_code' })
    const response = await fetch('https://api.weixin.qq.com/sns/jscode2session?' + query, { signal: AbortSignal.timeout(5000) })
    return response.json()
  }
}

// options.code2session 可注入假实现，测试不连接微信。
export function createWechat(db, ctx, { env, code2session, fetch = globalThis.fetch, log = console } = {}) {
  const { sql } = db
  const config = readConfig(db.root, env)
  const ready = !!config.appid
  if (config.error) log.warn('小程序通道未启用：' + config.error)
  const toSession = code2session || (ready ? codeToSession(config, fetch) : null)
  let pending = 0

  db.transaction(() => sql.exec(readFileSync(new URL('./wechat.sql', import.meta.url), 'utf8')))

  const saved = () => {
    const mp = db.load('settings')?.mp
    return { buyer: mp?.buyer === true, booster: mp?.booster === true }
  }
  // 没配置 AppID 和密钥时，开关不生效。
  const open = () => {
    const mp = saved()
    return { buyer: ready && mp.buyer, booster: ready && mp.booster }
  }

  /** 用小程序 wx.login 的登录码向微信换取 openid。网络调用，必须在事务之外。 */
  async function exchange(code) {
    if (!ready) throw new ApiError(503, '小程序尚未配置')
    if (typeof code !== 'string' || !/^[\x21-\x7e]{1,128}$/.test(code)) throw new ApiError(400, '登录凭证无效')
    if (pending >= MAX_PENDING) throw new ApiError(429, '登录的人太多，请稍后再试')
    pending++
    let body
    try {
      body = await toSession(code)
    } catch (error) {
      log.warn('微信登录接口请求失败', error?.name || 'Error')
      throw new ApiError(503, '微信登录暂时不可用，请稍后重试')
    } finally {
      pending--
    }
    if (!body?.errcode && typeof body?.openid === 'string' && /^[\w-]{6,64}$/.test(body.openid)) return body.openid
    const errcode = Number(body?.errcode)
    if (errcode === 40029 || errcode === 40163) throw new ApiError(401, '登录凭证已失效，请重新进入小程序')
    if (errcode === 45011) throw new ApiError(429, '登录过于频繁，请稍后再试')
    log.warn('微信登录接口返回错误', errcode || '没有 openid')
    throw new ApiError(503, '微信登录暂时不可用，请稍后重试')
  }

  /** 令牌对应的微信身份。格式不对、不存在或过期时为 null。 */
  function openidOf(token) {
    if (typeof token !== 'string' || !TOKEN.test(token)) return null
    return sql.prepare('SELECT openid FROM wechat_sessions WHERE digest=? AND expires>?').get(digest(token), ctx.now())?.openid ?? null
  }
  const account = (openid) => (openid ? sql.prepare('SELECT * FROM wechat_accounts WHERE openid=?').get(openid) : null)

  // 小程序里的员工只能是在职打手；停用或调岗后，原绑定不再有任何权限。
  function staffOf(row) {
    if (!row?.staff_id) return null
    return db.load('staff').find((st) => st.id === row.staff_id && st.status === 'active' && st.role === 'booster') || null
  }
  function buyerOf(row) {
    const user = row?.user_id && sql.prepare('SELECT * FROM users WHERE id=?').get(row.user_id)
    return user ? userFromRow(user) : null
  }

  /** 这个微信在买家域或员工域里是谁。对应开关没开、没有绑定时为 null。 */
  function subject(openid, realm) {
    const staff = realm === 'staff'
    if (!open()[staff ? 'booster' : 'buyer']) return null
    const row = account(openid)
    return staff ? staffOf(row) : buyerOf(row)
  }

  // 给小程序决定进哪个页面：bound 是有没有绑定，buyer、staff 是当前真正能用的身份。
  function state(openid) {
    const row = account(openid)
    const on = open()
    const st = on.booster ? staffOf(row) : null
    const user = on.buyer ? buyerOf(row) : null
    return {
      open: on,
      bound: { buyer: !!row?.user_id, staff: !!row?.staff_id },
      buyer: user ? { id: user.id, nickname: user.nickname } : null,
      staff: st ? { id: st.id, name: st.name, mustChangePassword: !!st.mustChangePassword } : null,
    }
  }

  function unbind(realm, id, keepOpenid = null) {
    const [column, stamp] = realm === 'staff' ? ['staff_id', 'staff_bound_at'] : ['user_id', 'user_bound_at']
    return sql.prepare(`UPDATE wechat_accounts SET ${column}=NULL, ${stamp}=NULL WHERE ${column}=? AND openid IS NOT ?`)
      .run(id, keepOpenid).changes > 0
  }

  // 改密码、重置密码、停用或调岗时网页登录全部失效，微信绑定同样作废；只保留正在改密码的这个微信。
  const revokeSessions = ctx.revokeStaff
  ctx.revokeStaff = (id, keepOpenid) => {
    revokeSessions(id)
    unbind('staff', id, keepOpenid)
  }

  function status() {
    const count = (column) => sql.prepare(`SELECT count(*) AS n FROM wechat_accounts WHERE ${column} IS NOT NULL`).get().n
    return { configured: ready, error: config.error || '', ...saved(), buyerBound: count('user_id'), staffBound: count('staff_id') }
  }

  function refuse(st, message, reason) {
    const error = new ApiError(403, message)
    error.attempt = { realm: 'staff', subject: st.id, reason }
    throw error
  }

  const routes = {
    // openid 由入口向微信换到后传进来，不读请求体，客户端无法自报身份。
    'POST /mp/login': (_, { openid }) => {
      const at = ctx.now()
      sql.prepare('DELETE FROM wechat_sessions WHERE expires<=?').run(at)
      // 只来过、没绑定、令牌也都过期的微信不留记录。
      sql.prepare(`DELETE FROM wechat_accounts WHERE user_id IS NULL AND staff_id IS NULL AND openid<>?
        AND openid NOT IN (SELECT openid FROM wechat_sessions)`).run(openid)
      sql.prepare(`INSERT INTO wechat_accounts(openid,created_at,last_seen_at) VALUES(?,?,?)
        ON CONFLICT(openid) DO UPDATE SET last_seen_at=excluded.last_seen_at`).run(openid, at, at)
      const token = 'mp.' + randomBytes(32).toString('hex')
      sql.prepare('INSERT INTO wechat_sessions VALUES(?,?,?)').run(digest(token), openid, at + SESSION_MS)
      sql.prepare(`DELETE FROM wechat_sessions WHERE openid=? AND digest NOT IN
        (SELECT digest FROM wechat_sessions WHERE openid=? ORDER BY expires DESC, rowid DESC LIMIT ?)`).run(openid, openid, MAX_SESSIONS)
      return { token, expires: at + SESSION_MS, ...state(openid) }
    },

    'POST /mp/logout': (_, { token }) => {
      sql.prepare('DELETE FROM wechat_sessions WHERE digest=?').run(digest(token))
      return true
    },

    // 打手用员工账号和密码绑定。失败次数和员工登录共用同一套限制与日志。
    'POST /mp/bind/staff': (d, { openid }) => {
      if (!open().booster) fail(403, MP_CLOSED.staff)
      const username = trimStr(d.username).toLowerCase()
      const st = db.load('staff').find((s) => s.username === username)
      checkCredential(sql, 'staff', st, username, () => valid(d.password, st?.passwordHash),
        st?.passwordHash ? '绑定小程序时员工密码错误' : '尚未开通员工登录')
      if (st.status !== 'active') refuse(st, '账号已停用，请联系管理员', '员工账号已停用')
      if (st.role !== 'booster') refuse(st, '小程序只支持打手账号，客服和管理员请使用网页后台', '非打手账号不能绑定小程序')
      const mine = account(openid)
      if (mine.staff_id && mine.staff_id !== st.id) fail(409, '这个微信已绑定其他打手账号，请先解除绑定')
      const at = ctx.now()
      // 打手换了微信：凭密码把绑定移到新微信，原微信立即失去打手权限。
      unbind('staff', st.id, openid)
      sql.prepare('UPDATE wechat_accounts SET staff_id=?, staff_bound_at=? WHERE openid=?').run(st.id, at, openid)
      st.lastLoginAt = at
      db.save('staff', [st])
      db.identify('staff:' + st.id)
      return { id: st.id, ...state(openid) }
    },

    // 顾客用管理员发的一次性开通码绑定，和网页注册用的是同一种码（后台「顾客」里核对 KOOK 本人后发放），用过即失效。
    // 绑定只是把这个微信认作该顾客，不设网页密码，顾客仍是代管账号。
    'POST /mp/bind/buyer': (d, { openid }) => {
      if (!open().buyer) fail(403, MP_CLOSED.buyer)
      const code = trimStr(d.code).toLowerCase()
      const at = ctx.now()
      const user = /^[0-9a-f]{32}$/.test(code) && sql.prepare(`SELECT u.id FROM customer_activations a JOIN users u ON u.id=a.user_id
        JOIN customer_roster c ON c.user_id=a.user_id AND c.kook_id=a.kook_id
        WHERE a.digest=? AND a.expires>? AND u.status='active'`).get(digest(code), at)
      if (!user) fail(409, '开通码无效或已过期，请联系客服重新获取')
      const mine = account(openid)
      if (mine.user_id && mine.user_id !== user.id) fail(409, '这个微信已绑定其他顾客，请先解除绑定')
      // 顾客换了微信：凭新的开通码把绑定移到新微信。
      unbind('buyer', user.id, openid)
      sql.prepare('UPDATE wechat_accounts SET user_id=?, user_bound_at=? WHERE openid=?').run(user.id, at, openid)
      sql.prepare('DELETE FROM customer_activations WHERE user_id=?').run(user.id)
      db.identify('buyer:' + user.id)
      return { id: user.id, ...state(openid) }
    },

    'POST /mp/unbind': (d, { openid }) => {
      const realm = d.realm
      if (realm !== 'staff' && realm !== 'buyer') fail(400, '请选择要解除的身份')
      const row = account(openid)
      const id = realm === 'staff' ? row.staff_id : row.user_id
      if (!id) fail(409, '这个微信没有绑定该身份')
      unbind(realm, id)
      db.identify(realm + ':' + id)
      return { id, ...state(openid) }
    },

    'GET /admin/mp/status': status,

    'POST /admin/mp/settings': (d) => {
      const settings = db.load('settings')
      const mp = saved()
      for (const key of ['buyer', 'booster']) {
        if (!(key in d)) continue
        if (typeof d[key] !== 'boolean') fail(400, '开关取值无效')
        mp[key] = d[key]
      }
      if ((mp.buyer || mp.booster) && !ready) fail(409, '还没有配置小程序的 AppID 和密钥，暂时不能开放')
      db.save('settings', { ...settings, mp })
      return status()
    },

    // 手机丢了或换了微信又进不去时，由管理员解除。
    'POST /admin/mp/unbind': (d) => {
      const realm = d.realm
      const id = trimStr(d.id)
      if ((realm !== 'staff' && realm !== 'buyer') || !id) fail(400, '请选择要解除绑定的账号')
      if (!unbind(realm, id)) fail(409, '该账号没有绑定微信')
      return { id }
    },
  }

  return { ready, routes, exchange, openidOf, subject, open }
}
