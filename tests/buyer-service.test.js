import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { cancelRefund, createOrder, getOrder, getOrderCounts, listOrders, payOrder, refundOrder } from '../src/api/order.js'
import { get, post } from '../src/api/request.js'
import { expectErr, setupDemoServices } from './helpers.js'

// 只替换请求层，覆盖商城 API 组装参数和模拟后端解析参数的全过程。
vi.mock('../src/api/request.js', () => ({ get: vi.fn(), post: vi.fn() }))

// 默认目录只有陪玩服务。临时上架一件代充商品以覆盖人工发货和混合订单列表。
function addTopup(env) {
  return env.admin('POST', '/admin/goods/save', {
    title: '测试代充',
    categoryId: 'df-war',
    price: 6000,
    limit: 3,
    image: { ph: { hue: 140, title: '代充' }, w: 300, h: 400 },
    deliver: {
      mode: 'manual',
      fields: ['充值单号'],
      form: ['游戏 UID', '游戏区服'].map((label) => ({ label, required: true, visible: 'staff' })),
    },
  })
}

describe('买家下单与服务进度', () => {
  let env

  beforeEach(() => {
    env = setupDemoServices()
    get.mockImplementation(async (path, data) => env.shop('GET', path, data))
    post.mockImplementation(async (path, data) => env.shop('POST', path, data))
  })

  it('按配置顺序提交资料，选填段位留空不会挤占联系方式', async () => {
    const form = [' PC 国服 ', '小舟', '', '微信 demo_22']
    const order = await createOrder({ goodsId: 'g1007', quantity: 2, form })
    expect(order.form.map((f) => [f.label, f.value])).toEqual([
      ['游戏区服', 'PC 国服'],
      ['游戏昵称', '小舟'],
      ['当前段位', ''],
      ['QQ / 微信', '微信 demo_22'],
    ])
    expect(order.amount).toBe(2 * order.goods.price)
    expect(order.goods.unit).toBe('小时')
  })

  it('缺少必填项或字段超长时拒绝下单，不自动补成演示值', async () => {
    const goods = { goodsId: 'g1010', quantity: 1 }
    for (const form of [undefined, ['一区', '  ', 'demo'], ['一区', '舟'.repeat(51), 'demo']]) {
      await expect(createOrder({ ...goods, form })).rejects.toMatchObject({ code: ERR.BAD_REQUEST })
    }
  })

  it('可以不指定或指定一人，旧请求和仅保存单人意向的历史订单仍可读取', async () => {
    const input = { goodsId: 'g1010', form: ['PC 国服', '小舟', 'demo'] }
    const { id, name } = env.staffOf('dashou2')
    const preferredBooster = { id, name, family: false }
    const single = { preferredBooster, preferredBoosters: [preferredBooster] }
    expect(await createOrder({ ...input, preferredBoosterIds: [] })).toMatchObject({ preferredBoosters: [], preferredBooster: null })
    expect(await createOrder({ ...input, preferredBoosterIds: [id] })).toMatchObject(single)
    const legacy = await createOrder({ ...input, preferredBoosterId: id })
    expect(legacy).toMatchObject(single)
    const orders = env.read('orders')
    const stored = orders.find((o) => o.id === legacy.id)
    stored.preferredBooster = preferredBooster
    delete stored.preferredBoosters
    env.write('orders', orders)
    env.api = env.make()
    expect(await getOrder(legacy.id)).toMatchObject(single)
    expect(env.admin('GET', '/admin/orders/detail', { id: legacy.id })).toMatchObject(single)
  })

  it('双人意向按选择顺序保留快照，付款后等待派单，客服可另派他人', async () => {
    env.write('orders', [])
    const preferredBoosters = ['dashou5', 'dashou2'].map((username) => {
      const { id, name } = env.staffOf(username)
      return { id, name, family: false }
    })
    const preferredBoosterIds = preferredBoosters.map((b) => b.id)
    const order = await createOrder({ goodsId: 'g1010', form: ['PC 国服', '小舟', 'demo'], preferredBoosterIds })
    const { id } = order
    expect(order.preferredBoosters).toEqual(preferredBoosters)
    expect(order.preferredBooster).toEqual(preferredBoosters[0])
    expect((await payOrder(id)).status).toBe('dispatching')
    const cs = env.as('kefu1')
    const queued = cs('GET', '/admin/workbench/cs').columns.dispatching.find((o) => o.id === id)
    expect(queued).toMatchObject({ preferredBoosters, boosterIds: [], boosters: [] })
    const actual = env.staffOf('dashou4')
    cs('POST', '/admin/orders/dispatch', { orderId: id, boosterIds: [actual.id] })
    cs('POST', '/admin/staff/booster', { id: preferredBoosterIds[1], name: '改名后' })
    expectErr(() => env.as('dashou2')('GET', '/admin/booster/order', { id }), ERR.NOT_FOUND)
    for (const view of [await getOrder(id), (await listOrders()).list[0]]) {
      expect(view.preferredBoosters).toEqual(preferredBoosters)
      expect(view).not.toHaveProperty('boosterIds')
      expect(view).not.toHaveProperty('boosters')
    }
    for (const view of [cs('GET', '/admin/orders/list').list[0], env.admin('GET', '/admin/orders/detail', { id })]) {
      expect(view).toMatchObject({ id, preferredBoosters, boosterIds: [actual.id] })
    }
  })

  it('进行中同时收录待派单和人工代充，退款及撤销后列表与角标同步', async () => {
    const before = await getOrderCounts()
    const topup = await createOrder({ goodsId: addTopup(env).id, form: ['100000002', '一区'] })
    expect(topup.form.map((f) => f.value)).toEqual(['100000002', '一区'])
    expect((await payOrder(topup.id)).status).toBe('delivering')
    const { id } = await createOrder({ goodsId: 'g1010', form: ['PC 国服', '小舟', 'demo'] })
    expect((await payOrder(id)).status).toBe('dispatching')
    const ongoing = async () => {
      const { list, total } = await listOrders({ status: 'ongoing' })
      expect((await getOrderCounts()).ongoing).toBe(total)
      return list.map((o) => o.id)
    }
    expect(await ongoing()).toEqual(expect.arrayContaining([topup.id, id]))
    expect((await getOrderCounts()).ongoing).toBe(before.ongoing + 2)
    await refundOrder(id, '不想要了')
    expect(await ongoing()).not.toContain(id)
    expect((await getOrderCounts()).aftersale).toBe(before.aftersale + 1)
    expect((await cancelRefund(id)).status).toBe('dispatching')
    expect(await ongoing()).toContain(id)
  })

  it('买家和客服看不到接单后可见的原值，退款完成后清除原值', async () => {
    const form = ['PC 国服', '钻石', 'demo-account', 'demo-secret', 'demo-contact']
    const order = await createOrder({ goodsId: 'g1009', quantity: 3, form })
    const { id } = await payOrder(order.id)
    const cs = env.as('kefu1')
    for (const view of [order, await getOrder(id), cs('GET', '/admin/orders/detail', { id })]) {
      expect(JSON.stringify(view)).not.toContain('demo-account')
      expect(JSON.stringify(view)).not.toContain('demo-secret')
    }
    await refundOrder(id, '不想要了')
    cs('POST', '/admin/orders/review', { orderId: id, approve: true })
    const saved = env.read('orders').find((o) => o.id === id)
    expect(saved.form.filter((f) => f.visible === 'serving').map((f) => f.value)).toEqual(['', ''])
  })
})
