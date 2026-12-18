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
import { withdrawalRoutes } from '../src/mock/withdrawals.js'
import { createAuth } from './auth.mjs'
import { auditRoutes } from './audit.mjs'
import { kookRoutes } from './kook.mjs'
import { digest } from './media.mjs'

const guest = new Set([
  'GET /shop/info', 'GET /categories', 'GET /banners', 'GET /goods/feed', 'GET /goods/detail', 'GET /boosters',
  'GET /auth/me', 'POST /auth/register', 'POST /auth/login', 'POST /auth/logout', 'POST /auth/recover',
  'GET /admin/setup', 'POST /admin/setup', 'POST /admin/login', 'POST /admin/logout',
])
const changeOnly = new Set(['GET /admin/me', 'POST /admin/me/password'])
// 商城关闭时买家侧只留店铺信息和退出登录，其余接口一律拒绝；后台和 KOOK 按钮不受影响。
const whileClosed = new Set(['GET /shop/info', 'POST /auth/logout'])
export const SHOP_CLOSED = '商城暂未开放'
const needsVersion = new Set(['/admin/orders/dispatch', '/admin/orders/team-code', '/orders/team-code'])
const unsupported = new Set(['/dev/reset', '/admin/dev/reset', '/orders/pay', '/admin/orders/deliver', '/admin/orders/refund'])

export function createApi(db) {
  const random = () => randomInt(2 ** 32) / 2 ** 32
  const ctx = { db, real: true, random, randStr: makeRandStr(random), now: Date.now,
    kookProfiles: db.kookProfiles, kookAvatarForBuyer: db.kookAvatarForBuyer,
    discardManaged: id => db.sql.prepare("DELETE FROM users WHERE id=? AND extra->>'managed'=1").run(id),
    load: db.load, save: db.save, customerCounters: db.customerCounters, settings: () => db.load('settings') }
  const svc = createOrderService(ctx)
  const employees = staffRoutes(ctx, svc)
  const auth = createAuth(db, ctx, employees['GET /admin/me'])
  const routes = {
    ...shopRoutes(ctx, svc), ...adminRoutes(ctx, svc), ...employees, ...workRoutes(ctx, svc),
    ...partnerRoutes(ctx, clearApplications), ...hallRoutes(ctx), ...customerRoutes(ctx), ...assistedRoutes(ctx, svc),
    ...withdrawalRoutes(ctx),
    ...auth.routes, ...auditRoutes(db), ...kookRoutes(db),
  }

  function canReadReport(cookies, id, url) {
    const me = auth.lookup('staff', cookies)
    if (me && !me.mustChangePassword) {
      if (['admin', 'cs'].includes(me.role)) return true
      try {
        const view = routes['GET /admin/booster/order']({ id }, { me })
        if (view.reports?.some(r => r.images.includes(url))) return true
      } catch (error) { if (!(error instanceof ApiError)) throw error }
    }
    const buyer = auth.lookup('buyer', cookies)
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
  function handle(method, path, data, { cookies = {}, key, subject: resolve, via } = {}) {
    const result = run(method, path, data, { cookies, key, resolve, via })
    // 提交后才通知机器人，网络调用不进入事务。
    if (method === 'POST') db.kook?.kick()
    return result
  }

  function run(method, path, data, { cookies, key, resolve, via }) {
    const write = method === 'POST'
    if (!write && path.startsWith('/files/')) {
      return db.transaction(() => ({ file: db.media.get(path.slice(7), (id, url) => canReadReport(cookies, id, url)) }), false)
    }
    const action = method + ' ' + path
    const route = routes[action]
    if (!route || unsupported.has(path) || path.startsWith('/admin/cards/')) fail(404, '接口不存在')
    const staff = path.startsWith('/admin/')
    if (resolve && (!staff || Object.hasOwn(auth.routes, action))) fail(403, '该操作不能从外部渠道执行')
    if (!staff && !whileClosed.has(action) && !shopOpen()) fail(403, SHOP_CLOSED)
    const realm = staff ? 'staff' : 'buyer'
    const record = write || path.endsWith('/export')
    const target = Object.hasOwn(auth.routes, action) || path === '/admin/audit/unlock' ? null : data.orderId || data.id || data.staffId || data.boosterId
    const targetId = typeof target === 'string' && /^[\w-]{1,64}$/.test(target) ? target : null
    let actor = 'guest'
    try {
      return db.transaction(() => {
        const subject = resolve ? resolve() : auth.lookup(realm, cookies)
        if (subject && !['/auth/login', '/admin/login', '/auth/register', '/auth/recover'].includes(path)) actor = realm + ':' + subject.id
        db.identify(actor)
        if (!guest.has(action)) {
          if (!subject) fail(401, '请先登录')
          if (staff && !rolesOf(action).includes(subject.role)) fail(403, '没有权限执行此操作')
          if (staff && subject.mustChangePassword && !changeOnly.has(action)) fail(403, '请先修改临时密码')
        }
        const meta = { realm, cookies, ...(staff ? { me: subject } : { buyer: subject, userId: subject?.id }) }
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
      }, record)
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

  return Object.assign(handle, { routes: Object.keys(routes), shopOpen })
}
