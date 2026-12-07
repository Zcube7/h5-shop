// 模拟后端：按 "METHOD /path" 分发。商城接口在 shop.js，后台接口在 admin.js，订单规则在 orders.js。
// 不依赖浏览器（测试就在 Node 里跑），下一期可以原样搬进 Node 服务。
import { ERR } from '../api/errors.js'
import { adminRoutes, checkAdmin, PUBLIC_ADMIN_ROUTES } from './admin.js'
import { createDb, defaultStorage } from './db.js'
import { ensureData } from './migrate.js'
import { createOrderService } from './orders.js'
import { DEFAULT_SETTINGS } from './seed.js'
import { shopRoutes } from './shop.js'
import { clone, fail, makeRandStr } from './util.js'

export { PAY_TIMEOUT_MS, TRANSITIONS } from './orders.js'

/**
 * storage：localStorage 或测试用的内存存储；now / random 可注入，测试里用来控制时间和随机数。
 * handle(method, path, data, meta)：meta.token = 后台登录令牌；meta.userId = 商城用户（默认 10001）。
 */
export function createMockServer({ storage = defaultStorage(), now = () => Date.now(), random = Math.random } = {}) {
  const db = createDb(storage)
  const ctx = {
    db,
    now,
    random,
    randStr: makeRandStr(random),
    load: (name) => db.load(name, []),
    save: (name, value) => db.save(name, value),
    settings: () => ({ ...DEFAULT_SETTINGS, ...db.load('settings', {}) }),
  }
  const svc = createOrderService(ctx)
  const routes = { ...shopRoutes(ctx, svc), ...adminRoutes(ctx, svc) }

  return {
    handle(method, path, data, meta = {}) {
      const key = `${String(method).toUpperCase()} ${path}`
      const fn = routes[key]
      if (!fn) fail(ERR.NOT_FOUND, `接口不存在：${method} ${path}`)
      ensureData(ctx)
      svc.settleExpired()
      if (path.startsWith('/admin/') && !PUBLIC_ADMIN_ROUTES.has(key)) checkAdmin(ctx, meta.token)
      // 深拷贝一次：调用方改返回值不会影响存储里的数据
      return clone(fn(data ?? {}, meta))
    },
  }
}

let instance = null
export function getMockServer() {
  if (!instance) instance = createMockServer()
  return instance
}
