// 测试共用：内存存储 + 可拨动的时钟 + 固定随机数
import { expect } from 'vitest'
import { createMemoryStorage, PREFIX } from '../src/mock/db.js'
import { createMockServer } from '../src/mock/server.js'
import { mulberry32 } from '../src/mock/seed.js'

export const START = Date.UTC(2026, 10, 20, 2, 0, 0)

export function setup() {
  const env = { storage: createMemoryStorage(), clock: START }
  env.make = () => createMockServer({ storage: env.storage, now: () => env.clock, random: mulberry32(7) })
  env.api = env.make()
  /** 商城接口（当前用户 10001） */
  env.shop = (method, path, data) => env.api.handle(method, path, data)
  env.token = ''
  /** 后台接口：第一次调用时自动登录 */
  env.admin = (method, path, data) => {
    if (!env.token) env.token = env.api.handle('POST', '/admin/login', { username: 'admin', password: 'admin123' }).token
    return env.api.handle(method, path, data, { token: env.token })
  }
  env.create = (goodsId = 'g001', quantity = 1) => env.shop('POST', '/orders/create', { goodsId, quantity })
  env.pay = (orderId) => env.shop('POST', '/orders/pay', { orderId })
  /** 直接读写存储里的集合（模拟极端情况用） */
  env.read = (name) => JSON.parse(env.storage.getItem(PREFIX + name))
  env.write = (name, value) => env.storage.setItem(PREFIX + name, JSON.stringify(value))
  return env
}

export function expectErr(fn, code) {
  try {
    fn()
  } catch (e) {
    expect(e.name).toBe('ApiError')
    expect(e.code).toBe(code)
    return e
  }
  throw new Error('expected ApiError')
}
