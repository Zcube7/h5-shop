// 测试共用：内存存储 + 可拨动的时钟 + 固定随机数
import { expect } from 'vitest'
import { demoAccount } from '../src/constants/staff.js'
import { createMemoryStorage, PREFIX } from '../src/mock/db.js'
import { buildDemoData } from '../src/mock/demo.js'
import { createMockServer } from '../src/mock/server.js'
import { buildDemoServices, mulberry32 } from '../src/mock/seed.js'
import { buildLegacyData } from './fixtures/legacy.js'

export const START = Date.UTC(2026, 10, 20, 2, 0, 0)

/**
 * catalog：'legacy' = 冻结的旧商品目录（加陪玩服务之前的 120 件商品，老测试都基于它）；
 *          'new' = 现在的陪玩目录和演示数据。
 */
export function setup({ catalog = 'legacy' } = {}) {
  const env = { storage: createMemoryStorage(), clock: START }
  const buildData = catalog === 'legacy' ? buildLegacyData : buildDemoData
  env.make = () => createMockServer({ storage: env.storage, now: () => env.clock, random: mulberry32(7), buildData })
  env.api = env.make()
  /** 商城接口（当前用户 10001） */
  env.shop = (method, path, data) => env.api.handle(method, path, data)
  env.token = ''
  /** 后台接口：第一次调用时自动登录 */
  env.admin = (method, path, data) => {
    if (!env.token) env.token = env.api.handle('POST', '/admin/login', { username: 'admin', password: 'admin123' }).token
    return env.api.handle(method, path, data, { token: env.token })
  }
  /** 用某个演示员工的身份调后台接口（kefu1、dashou1……），第一次调用时自动登录 */
  const tokens = {}
  env.as = (username) => (method, path, data) => {
    if (!tokens[username]) tokens[username] = env.api.handle('POST', '/admin/login', { username, password: demoAccount(username).password }).token
    return env.api.handle(method, path, data, { token: tokens[username] })
  }
  /** 员工记录（按账号找） */
  env.staffOf = (username) => env.read('staff').find((s) => s.username === username)
  env.create = (goodsId = 'g001', quantity = 1, extraData = {}) => env.shop('POST', '/orders/create', { goodsId, quantity, ...extraData })
  env.pay = (orderId) => env.shop('POST', '/orders/pay', { orderId })
  /** 直接读写存储里的集合（模拟极端情况用） */
  env.read = (name) => JSON.parse(env.storage.getItem(PREFIX + name))
  env.write = (name, value) => env.storage.setItem(PREFIX + name, JSON.stringify(value))
  return env
}

/** 恢复演示历史中的计价服务，用于测试按局代练、选填段位等下单规则。 */
export function setupDemoServices() {
  const env = setup({ catalog: 'new' })
  env.shop('GET', '/shop/info')
  env.write('goods', buildDemoServices(env.clock))
  return env
}

/** 先核对当前派单组合，再由客服明确开始服务。 */
export function startService(cs, orderId) {
  const { status, stateAt, boosterIds: ids } = cs('GET', '/admin/orders/detail', { id: orderId })
  return cs('POST', '/admin/orders/start', { orderId, expectedAssignment: { status, stateAt, ids } })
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
