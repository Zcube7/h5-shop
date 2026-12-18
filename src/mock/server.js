// 模拟后端：按 "METHOD /path" 分发。
// 商城接口在 shop.js；后台接口在 admin.js（商品、订单、用户、设置）、staff.js（员工、登录）、work.js（派单台、打手工作台）；
// 订单规则在 orders.js，各角色能看到的订单字段在 views.js。
// 不依赖浏览器（测试就在 Node 里跑），以后可以原样搬进 Node 服务。
import { ERR } from '../api/errors.js'
import { ADMIN_ROUTE_ROLES, adminRoutes } from './admin.js'
import { ASSISTED_ROUTE_ROLES, assistedRoutes } from './assisted.js'
import { createDb, defaultStorage } from './db.js'
import { buildInitialData } from './demo.js'
import { ensureData } from './migrate.js'
import { customerRoutes } from './customers.js'
import { createOrderService } from './orders.js'
import { PARTNER_ROUTE_ROLES, partnerRoutes } from './partners.js'
import { clearApplications, hallRoutes, HALL_ROUTE_ROLES } from './hall.js'
import { DEFAULT_SETTINGS } from './seed.js'
import { shopRoutes } from './shop.js'
import { checkAdmin, PUBLIC_ADMIN_ROUTES, STAFF_ROUTE_ROLES, staffRoutes } from './staff.js'
import { clone, fail, makeRandStr } from './util.js'
import { WORK_ROUTE_ROLES, workRoutes } from './work.js'
import { WITHDRAWAL_ROUTE_ROLES, withdrawalRoutes } from './withdrawals.js'

export { PAY_TIMEOUT_MS, TRANSITIONS } from './orders.js'

// 后台接口哪些角色能用；没写的默认只有管理员能用
const ROUTE_ROLES = {
  ...ADMIN_ROUTE_ROLES, ...STAFF_ROUTE_ROLES, ...WORK_ROUTE_ROLES,
  ...PARTNER_ROUTE_ROLES, ...HALL_ROUTE_ROLES, ...ASSISTED_ROUTE_ROLES, ...WITHDRAWAL_ROUTE_ROLES,
}
export const rolesOf = (key) => ROUTE_ROLES[key] || ['admin']

/**
 * storage：localStorage 或测试用的内存存储；now / random 可注入，测试里用来控制时间和随机数；
 * buildData：生成初始数据，测试可显式注入历史订单或旧目录。
 * handle(method, path, data, meta)：meta.token = 后台登录令牌。后台接口的 meta 里会带上 me（当前员工）。
 */
export function createMockServer({ storage = defaultStorage(), now = () => Date.now(), random = Math.random, buildData = buildInitialData } = {}) {
  const db = createDb(storage)
  const ctx = {
    db,
    now,
    random,
    buildData,
    randStr: makeRandStr(random),
    load: (name) => db.load(name, []),
    save: (name, value) => db.save(name, value),
    settings: () => ({ ...DEFAULT_SETTINGS, ...db.load('settings', {}) }),
  }
  const svc = createOrderService(ctx)
  const routes = {
    ...shopRoutes(ctx, svc), ...adminRoutes(ctx, svc), ...staffRoutes(ctx, svc), ...workRoutes(ctx, svc),
    ...partnerRoutes(ctx, clearApplications), ...hallRoutes(ctx), ...customerRoutes(ctx), ...assistedRoutes(ctx, svc),
    ...withdrawalRoutes(ctx),
  }

  return {
    handle(method, path, data, meta = {}) {
      const key = `${String(method).toUpperCase()} ${path}`
      const fn = routes[key]
      if (!fn) fail(ERR.NOT_FOUND, `接口不存在：${method} ${path}`)
      ensureData(ctx)
      svc.settleExpired()
      let m = meta
      if (path.startsWith('/admin/') && !PUBLIC_ADMIN_ROUTES.has(key)) {
        const me = checkAdmin(ctx, meta.token)
        if (!rolesOf(key).includes(me.role)) fail(ERR.FORBIDDEN, '没有权限做这个操作')
        m = { ...meta, me }
      }
      // 深拷贝一次：调用方改返回值不会影响存储里的数据
      return clone(fn(data ?? {}, m))
    },
    /** 全部接口（测试「路由 × 角色」用） */
    routeKeys: () => Object.keys(routes),
  }
}

let instance = null
export function getMockServer() {
  if (!instance) instance = createMockServer()
  return instance
}
