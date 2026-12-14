import { describe, expect, it } from 'vitest'
import { createDb, createMemoryStorage, PREFIX } from '../src/mock/db.js'
import { buildDemoData, CURRENT_USER_ID } from '../src/mock/demo.js'
import { SCHEMA } from '../src/mock/migrate.js'
import { createMockServer } from '../src/mock/server.js'
import { START } from './helpers.js'

function openShop(seed) {
  const storage = createMemoryStorage()
  const db = createDb(storage)
  if (seed) {
    for (const [k, v] of Object.entries(seed)) db.save(k, v)
    db.save('schema', 11)
  }
  const connect = () => createMockServer({ storage, now: () => START })
  const api = connect()
  const read = (key) => db.load(key)
  const admin = () => {
    const { token } = api.handle('POST', '/admin/login', { username: 'admin', password: 'admin123' })
    return (path) => api.handle('GET', '/admin/' + path, {}, { token })
  }
  return { storage, read, api, admin, connect }
}

describe('不再展示系统生成的交易', () => {
  it('首次打开及重置后都只有当前顾客，没有示例交易，员工、商品和虚拟销量照常初始化', () => {
    const { api, admin, read } = openShop()
    const example = buildDemoData(START)
    const expected = example.goods.map(({ id, sales }) => [id, sales])
    for (const reset of [false, true]) {
      if (reset) api.handle('POST', '/dev/reset')
      const get = admin()
      expect(get('orders/counts').all).toBe(0)
      expect(get('users/list').list.map((u) => u.id)).toEqual([CURRENT_USER_ID])
      expect(get('families').total).toBe(0)
      expect(get('staff/list')).toHaveLength(example.staff.length)
      expect(read('goods').map(({ id, sales }) => [id, sales])).toEqual(expected)
      expect(Object.values(get('workbench/cs').counts).every((n) => n === 0)).toBe(true)
      expect(get('dashboard').topGoods).toEqual([])
      expect(read('images')).toEqual([])
      expect(api.handle('GET', '/user/profile').vip.spent).toBe(0)
      const order = api.handle('POST', '/orders/create', { goodsId: 'secret-01', optionId: 'p03' })
      expect(order.status).toBe('dispatching')
      expect(get('orders/counts').all).toBe(1)
    }
  })

  it('v11 一次性清理原始示例数据，只更新订单、顾客、报单图片和版本号', () => {
    const data = buildDemoData(START)
    expect(data.orders.some((o) => o.userId === CURRENT_USER_ID)).toBe(true)
    expect(data.images.length).toBeGreaterThan(0)
    expect(data.users.some((u) => u.familyLockedAt)).toBe(true)
    data.goods[0].sales = 76543
    data.staff[3].name = '已编辑员工'
    data.partners = [{ from: 's4', to: 's5', accepted: true }]
    data.adminSessions = [{ token: 'existing', staffId: 's1', expireAt: START + 120000 }]
    const { api, storage, read, connect } = openShop(data)
    const snapshot = () => Object.fromEntries(storage.keys().map((key) => [key, storage.getItem(key)]))
    const before = snapshot()
    expect(api.handle('GET', '/admin/orders/list', {}, { token: 'existing' }).total).toBe(0)
    expect(read('orders')).toEqual([])
    expect(read('images')).toEqual([])
    expect(read('users')).toEqual(data.users.filter((u) => u.id === CURRENT_USER_ID))
    expect(read('schema')).toBe(SCHEMA)
    const after = snapshot()
    expect(Object.keys(after).filter((k) => before[k] !== after[k]).sort()).toEqual(
      ['images', 'orders', 'schema', 'users'].map((name) => PREFIX + name)
    )
    connect().handle('GET', '/shop/info')
    expect(snapshot()).toEqual(after)
  })

  it('手动下单和关联截图、当前用户资料、关联买家以及与预置编号重合的自建资料全部保留', () => {
    const data = buildDemoData(START)
    const current = data.users.find((u) => u.id === CURRENT_USER_ID)
    Object.assign(current, { nickname: '顾客自定义', familyIds: ['s4', 's6'], familyLockedAt: START, familyLockedCount: 2 })
    const linked = data.users.find((u) => u.id !== CURRENT_USER_ID && !u.familyLockedAt)
    const changed = data.users.find((u) => u !== linked && u !== current && !u.familyLockedAt)
    changed.joinedAt += 99
    const own = { ...data.orders[0], id: 'manual-1', userId: CURRENT_USER_ID, status: 'dispatching',
      hallEntries: [{ ids: ['s4'], at: START }], reports: [{ text: '手动报单', imageIds: ['my-image'] }] }
    delete own.demo
    const another = { ...own, id: 'manual-2', userId: linked.id, reports: [] }
    data.orders.push(own, another)
    const picture = { id: 'my-image', orderId: own.id, image: { url: 'test.png' } }
    data.images.push(picture)
    const { api, read, connect } = openShop(data)
    expect(api.handle('GET', '/orders/list').total).toBe(1)
    expect(read('orders')).toEqual([own, another])
    expect(read('images')).toEqual([picture])
    expect(read('users')).toHaveLength(3)
    expect(read('users')).toEqual(expect.arrayContaining([current, linked, changed]))
    const manual = api.handle('POST', '/orders/create', { goodsId: 'secret-01', optionId: 'p03' })
    expect(connect().handle('GET', '/orders/detail', { id: manual.id }).status).toBe('dispatching')
    expect(read('orders')).toHaveLength(3)
  })
})
