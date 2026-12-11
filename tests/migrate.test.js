// 加后台之前的旧数据（只有 h5shop:orders 和 h5shop:profile）打开后能保留
import { describe, expect, it } from 'vitest'
import { PREFIX } from '../src/mock/db.js'
import { setup } from './helpers.js'

const oldOrder = (id, status, extra = {}) => ({
  id,
  status,
  goods: { id: 'g046', title: '旧课程', image: { url: 'data:image/svg+xml,old', w: 600, h: 800 }, price: 2990, deliverType: 'link' },
  quantity: 1,
  amount: 2990,
  remark: '',
  createdAt: Date.UTC(2026, 10, 1),
  expireAt: Date.UTC(2026, 10, 1) + 15 * 60 * 1000,
  paidAt: null,
  deliveredAt: null,
  cancelledAt: null,
  cancelReason: '',
  refundedAt: null,
  refundReason: '',
  deliverables: [],
  ...extra,
})

function withOldData() {
  const env = setup()
  const paid = Date.UTC(2026, 10, 1, 0, 1)
  env.storage.setItem(
    `${PREFIX}orders`,
    JSON.stringify([
      oldOrder('202611010800001111', 'completed', {
        paidAt: paid,
        deliveredAt: paid,
        deliverables: [{ title: '', fields: [{ label: '下载链接', value: 'https://pan.example.com/s/old' }] }],
      }),
      oldOrder('202611010800002222', 'refunded', {
        goods: { id: 'g001', title: '旧兑换码', image: { url: 'data:image/svg+xml,old', w: 600, h: 600 }, price: 990, deliverType: 'code' },
        amount: 990,
        paidAt: paid,
        deliveredAt: paid,
        refundedAt: paid + 60000,
        refundReason: '买错了',
      }),
    ]),
  )
  env.storage.setItem(`${PREFIX}profile`, JSON.stringify({ id: '10001', nickname: '老顾客', phone: '13800000000', bio: '你好' }))
  return env
}

describe('旧数据迁移', () => {
  it('个人信息并入用户 10001，旧订单补上新字段', () => {
    const env = withOldData()
    const me = env.shop('GET', '/user/profile')
    expect(me).toMatchObject({ id: '10001', nickname: '老顾客', phone: '13800000000', bio: '你好' })
    expect(me.vip.spent).toBe(2990) // 已完成的算消费，已退款的不算

    const list = env.shop('GET', '/orders/list', { status: 'all' }).list
    expect(list.map((o) => o.id).sort()).toEqual(['202611010800001111', '202611010800002222'])
    const done = list.find((o) => o.status === 'completed')
    expect(done.userId).toBe('10001')
    expect(done.goods.deliverMode).toBe('fixed')
    expect(done.goods.categoryId).toBe('c4')
    expect(done.goods.image.url).toBe('data:image/svg+xml,old')
    expect(done.deliverables[0].fields[0].value).toBe('https://pan.example.com/s/old')
    expect(done.events.map((e) => e.text)).toEqual(['提交订单', '支付成功', '已自动发货'])
    const refunded = list.find((o) => o.status === 'refunded')
    expect(refunded.goods.deliverMode).toBe('card')
    expect(refunded.refundRequestedAt).toBe(refunded.refundedAt)
    expect(refunded.events.at(-1).text).toBe('退款：买错了')
  })

  it('迁移只做一次：旧 key 删掉，记下数据版本；演示数据照常生成', () => {
    const env = withOldData()
    env.shop('GET', '/shop/info')
    expect(env.storage.getItem(`${PREFIX}profile`)).toBe(null)
    expect(env.read('schema')).toBe(3)
    expect(env.read('users')).toHaveLength(81)
    expect(env.read('goods')).toHaveLength(120)
    // 迁移过的旧订单在后台也能看到
    expect(env.admin('GET', '/admin/orders/list', { buyer: '10001' }).total).toBe(2)
    // 再打开一次不会重复迁移
    env.api = env.make()
    expect(env.shop('GET', '/orders/counts').all).toBe(2)
  })

  it('迁移过来的已完成订单：付款超过 7 天不能退款', () => {
    const env = withOldData()
    const done = env.shop('GET', '/orders/list', { status: 'completed' }).list[0]
    expect(done.canRefund).toBe(false) // 11-01 付款，现在是 11-20
  })
})
