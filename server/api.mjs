import { randomInt } from 'node:crypto'
import { ApiError } from '../src/api/errors.js'
import { adminRoutes } from '../src/mock/admin.js'
import { assistedRoutes } from '../src/mock/assisted.js'
import { customerRoutes } from '../src/mock/customers.js'
import { clearApplications, hallRoutes } from '../src/mock/hall.js'
import { createOrderService } from '../src/mock/orders.js'
import { partnerRoutes } from '../src/mock/partners.js'
import { rolesOf } from '../src/mock/server.js'
import { shopRoutes } from '../src/mock/shop.js'
import { staffRoutes } from '../src/mock/staff.js'
import { fail, makeRandStr } from '../src/mock/util.js'
import { workRoutes } from '../src/mock/work.js'
import { createAuth } from './auth.mjs'
import { auditRoutes } from './audit.mjs'
import { kookRoutes } from './kook.mjs'
import { digest } from './media.mjs'
import { createWechat, MP_CLOSED } from './wechat.mjs'

const guest = new Set([
  'GET /shop/info', 'GET /categories', 'GET /banners', 'GET /goods/feed', 'GET /goods/detail', 'GET /boosters',
  'GET /auth/me', 'POST /auth/register', 'POST /auth/login', 'POST /auth/logout', 'POST /auth/recover',
  'GET /admin/setup', 'POST /admin/setup', 'POST /admin/login', 'POST /admin/logout',
])
const changeOnly = new Set(['GET /admin/me', 'POST /admin/me/password'])
// 商城关闭时买家侧只留店铺信息和退出登录，其余接口一律拒绝；后台和 KOOK 按钮不受影响。
const whileClosed = new Set(['GET /shop/info', 'POST /auth/logout'])
export const SHOP_CLOSED = '商城暂未开放'
// 小程序顾客端能用的买家接口：订单、售后和会员。商品、打手的浏览和下单不在其中（小程序内下单必须走微信的虚拟支付，尚未接入）。
// 打手接口不单列，凡是打手角色可用的后台接口都放行。
const mpBuyer = new Set([
  'GET /shop/info', 'GET /orders/list', 'GET /orders/detail', 'GET /orders/counts',
  'POST /orders/team-code', 'POST /orders/cancel', 'POST /orders/refund', 'POST /orders/refund-cancel',
  'GET /user/profile', 'POST /user/profile', 'GET /user/vip-family', 'POST /user/vip-family',
])
// 换发和交还令牌不记操作日志，绑定和解绑才记。
const unrecorded = new Set(['POST /mp/login', 'POST /mp/logout'])
const needsVersion = new Set(['/admin/orders/dispatch', '/admin/orders/team-code', '/orders/team-code'])
const unsupported = new Set(['/dev/reset', '/admin/dev/reset', '/orders/pay', '/admin/orders/deliver', '/admin/orders/refund'])

export function createApi(db, { wechat } = {}) {
  const random = () => randomInt(2 ** 32) / 2 ** 32
  const ctx = { db, real: true, random, randStr: makeRandStr(random), now: Date.now,
    kookProfiles: db.kookProfiles, kookAvatarForBuyer: db.kookAvatarForBuyer,
    discardManaged: id => db.sql.prepare("DELETE FROM users WHERE id=? AND extra->>'managed'=1").run(id),
    load: db.load, save: db.save, customerCounters: db.customerCounters, settings: () => db.load('settings') }
  const svc = createOrderService(ctx)
  const employees = staffRoutes(ctx, svc)
  const auth = createAuth(db, ctx, employees['GET /admin/me'])
  const mp = createWechat(db, ctx, wechat)
  const routes = {
    ...shopRoutes(ctx, svc), ...adminRoutes(ctx, svc), ...employees, ...workRoutes(ctx, svc),
    ...partnerRoutes(ctx, clearApplications), ...hallRoutes(ctx), ...customerRoutes(ctx), ...assistedRoutes(ctx, svc),
    ...auth.routes, ...auditRoutes(db), ...kookRoutes(db), ...mp.routes,
  }

  // who(realm)：当前请求在买家域或员工域里的登录人。
  function canReadReport(who, id, url) {
    const me = who('staff')
    if (me && !me.mustChangePassword) {
      if (['admin', 'cs'].includes(me.role)) return true
      try {
        const view = routes['GET /admin/booster/order']({ id }, { me })
        if (view.reports?.some(r => r.images.includes(url))) return true
      } catch (error) { if (!(error instanceof ApiError)) throw error }
    }
    const buyer = who('buyer')
    if (!buyer) return false
    try {
      return routes['GET /orders/detail']({ id }, { userId: buyer.id }).report?.images.includes(url)
    } catch (error) {
      if (!(error instanceof ApiError)) throw error
      return false
    }
  }

  // 幂等表只存操作指纹及订单编号。重试按当前权限重新投影，避免保存历史组队码或截图。
  function mutateOrder(path, data, meta, actor, key, run) {
    const creating = path === '/orders/create' || path === '/admin/orders/create'
    if (path === '/admin/orders/review' && typeof data.approve !== 'boolean') fail(400, '请选择售后处理结果')
    const hall = path.startsWith('/admin/booster/hall/')
    const id = data.orderId
    if (!creating && (typeof id !== 'string' || !id)) fail(400, '请提供订单编号')
    if (creating && !key) fail(400, '缺少下单请求编号，请刷新后再试')
    if (key && !/^[\w.-]{1,128}$/.test(key)) fail(400, '请求编号格式有误')
    const fp = digest(JSON.stringify(data))
    if (key) {
      const prev = db.sql.prepare('SELECT fingerprint,order_id FROM request_keys WHERE actor=? AND action=? AND key=?').get(actor, path, key)
      if (prev) {
        if (prev.fingerprint !== fp) fail(409, '请求编号已使用，请重新提交')
        if (hall) return true
        if (['/admin/booster/decline', '/admin/booster/give-up', '/admin/orders/hall-size'].includes(path)) return true
        const detail = !meta.me ? 'GET /orders/detail' : meta.me.role === 'booster' ? 'GET /admin/booster/order' : 'GET /admin/orders/detail'
        return routes[detail]({ id: prev.order_id }, meta)
      }
    }
    // 报名时还没有派单关系。其他组报名也会改变版本，按当下的开放状态和本人报名记录校验。
    if (!creating && !hall && (data.version != null || needsVersion.has(path))) {
      const row = db.sql.prepare('SELECT user_id,version FROM orders WHERE id=?').get(id)
      if (!row || (!meta.me && row.user_id !== meta.userId)) fail(404, '订单不存在')
      let sameRound = false
      if (meta.me?.role === 'booster') {
        // 同一批次中，两位打手可分别接单，即使另一位刚刚确认。
        const active = db.sql.prepare('SELECT round FROM order_assignments WHERE order_id=? AND staff_id=? AND ended_at IS NULL').get(id, meta.me.id)
        if (!active) fail(404, '订单不存在')
        sameRound = path === '/admin/booster/accept' && Number.isInteger(data.version)
          && data.version >= active.round && data.version <= row.version
      }
      if (row.version !== data.version && !sameRound) fail(409, '订单已更新，请刷新后重试')
    }
    const result = run()
    if (key) db.sql.prepare('INSERT INTO request_keys VALUES(?,?,?,?,?)').run(actor, path, key, fp, creating ? result.id : id)
    return result
  }

  // subject 为函数时由调用方在同一事务内确定身份（KOOK 按钮），不读取 Cookie 会话。
  // via 为 'mp' 时是小程序：身份来自 token 绑定的微信；登录时由入口传入刚向微信换到的 openid。
  function handle(method, path, data, { cookies = {}, key, subject: resolve, via, token, openid } = {}) {
    const result = run(method, path, data, { cookies, key, resolve, via, token, openid })
    // 提交后才通知机器人，网络调用不进入事务。
    if (method === 'POST') db.kook?.kick()
    return result
  }

  function run(method, path, data, { cookies, key, resolve, via, token, openid }) {
    const write = method === 'POST'
    const viaMp = via === 'mp'
    // 小程序认令牌绑定的微信，网页认 Cookie 会话，两边的登录互不通用。
    const lookup = (realm, wx) => (viaMp ? mp.subject(wx, realm) : auth.lookup(realm, cookies))
    if (!write && path.startsWith('/files/')) {
      return db.transaction(() => {
        const wx = viaMp ? mp.openidOf(token) : null
        return { file: db.media.get(path.slice(7), (id, url) => canReadReport((realm) => lookup(realm, wx), id, url)) }
      }, false)
    }
    const action = method + ' ' + path
    const route = routes[action]
    if (!route || unsupported.has(path) || path.startsWith('/admin/cards/')) fail(404, '接口不存在')
    const staff = path.startsWith('/admin/')
    // 小程序自己的登录、绑定接口：不属于买家域或员工域，也只能从小程序通道进来。
    const own = path.startsWith('/mp/')
    if (own && !viaMp) fail(404, '接口不存在')
    if (viaMp && !own) {
      const allowed = staff ? rolesOf(action).includes('booster') && action !== 'POST /admin/logout' : mpBuyer.has(action)
      if (!allowed) fail(403, '小程序不支持此操作')
      if (!mp.open()[staff ? 'booster' : 'buyer']) fail(403, MP_CLOSED[staff ? 'staff' : 'buyer'])
    }
    if (resolve && (!staff || Object.hasOwn(auth.routes, action))) fail(403, '该操作不能从外部渠道执行')
    // 小程序有自己的开关，不跟随商城前台的开关。
    if (!staff && !viaMp && !whileClosed.has(action) && !shopOpen()) fail(403, SHOP_CLOSED)
    const realm = staff ? 'staff' : 'buyer'
    const record = (write && !unrecorded.has(action)) || path.endsWith('/export')
    const target = Object.hasOwn(auth.routes, action) || path === '/admin/audit/unlock' ? null : data.orderId || data.id || data.boosterId
    const targetId = typeof target === 'string' && /^[\w-]{1,64}$/.test(target) ? target : null
    let actor = 'guest'
    try {
      return db.transaction(() => {
        const wx = !viaMp ? undefined : action === 'POST /mp/login' ? openid : mp.openidOf(token)
        if (own && !wx) fail(401, '请先登录')
        const subject = own ? null : resolve ? resolve() : lookup(realm, wx)
        if (subject && !['/auth/login', '/admin/login', '/auth/register', '/auth/recover'].includes(path)) actor = realm + ':' + subject.id
        db.identify(actor)
        if (!guest.has(action) && !own) {
          if (!subject) fail(401, '请先登录')
          if (staff && !rolesOf(action).includes(subject.role)) fail(403, '没有权限执行此操作')
          if (staff && subject.mustChangePassword && !changeOnly.has(action)) fail(403, '请先修改临时密码')
        }
        const meta = own ? { via, openid: wx, token }
          : { realm, cookies, via, openid: wx, ...(staff ? { me: subject } : { buyer: subject, userId: subject?.id }) }
        const run = () => route(data, meta)
        const isOrder = write && /^\/(?:orders\/|admin\/orders\/|admin\/booster\/(?:hall\/|accept|decline|give-up|report))/.test(path)
        const result = isOrder ? mutateOrder(path, data, meta, actor, key, run) : run()
        if (record) {
          const label = path === '/admin/booster/partner/respond' ? (data.accept ? 'partner.accept' : 'partner.reject')
            : path === '/admin/staff/export' && data.withNote === '1' ? 'staff.export-note' : action
          const target = path === '/admin/audit/unlock' ? result.target : targetId || result?.id || null
          db.audit(via ? via + ':' + label : label, target)
        }
        if (result && typeof result === 'object' && typeof result.__async === 'function') {
          return { after: result.__async, cookie: meta.cookie }
        }
        return { data: result ?? null, cookie: meta.cookie }
      }, write || record)
    } catch (error) {
      if (record) db.transaction(() => {
        db.identify(actor)
        db.audit(via ? via + ':' + action : action, targetId, error instanceof ApiError ? error.code : 500, error)
      })
      throw error
    }
  }

  function shopOpen() {
    return db.load('settings')?.shopOpen !== false
  }

  return Object.assign(handle, { routes: Object.keys(routes), shopOpen, mp: { exchange: mp.exchange } })
}
