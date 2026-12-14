// 商城（买家）侧：下单、付款、卡密、人工发货、退款、超时、列表
import { beforeEach, describe, expect, it } from 'vitest'
import { PAY_TIMEOUT_MS } from '../src/mock/server.js'
import { DAY } from '../src/mock/util.js'
import { expectErr, setup } from './helpers.js'

let env

beforeEach(() => {
  env = setup()
})

const stockOf = (id) => env.shop('GET', '/goods/detail', { id }).stock
const cardStats = (goodsId) => env.admin('GET', '/admin/cards/list', { goodsId }).stats

describe('下单', () => {
  it('新订单是待付款，金额 = 单价 × 数量，15 分钟后过期', () => {
    const g = env.shop('GET', '/goods/detail', { id: 'g002' })
    const o = env.create('g002', 3)
    expect(o.status).toBe('pending')
    expect(o.amount).toBe(g.price * 3)
    expect(Number.isInteger(o.amount)).toBe(true)
    expect(o.expireAt - o.createdAt).toBe(PAY_TIMEOUT_MS)
    expect(o.deliverables).toEqual([])
    expect(o.userId).toBe('10001')
    expect(o).not.toHaveProperty('cardIds') // 买家看不到卡密编号和后台备注
    expect(o).not.toHaveProperty('adminRemark')
  })

  it('数量越界、商品不存在都拒绝', () => {
    expectErr(() => env.create('g001', 0), 400)
    expectErr(() => env.create('g001', 6), 400)
    expectErr(() => env.create('g001', 1.5), 400)
    expectErr(() => env.create('nope', 1), 404)
  })

  it('固定内容商品每单限购 1 件', () => {
    expect(env.shop('GET', '/goods/detail', { id: 'g046' }).limit).toBe(1)
    expectErr(() => env.create('g046', 2), 400)
  })

  it('付款时限跟着设置走', () => {
    env.admin('POST', '/admin/settings', { payTimeoutMin: 30 })
    const o = env.create()
    expect(o.expireAt - o.createdAt).toBe(30 * 60 * 1000)
  })
})

describe('卡密', () => {
  it('下单锁定、付款售出、取消放回', () => {
    const before = stockOf('g001')
    const a = env.create('g001', 2)
    expect(stockOf('g001')).toBe(before - 2)
    expect(cardStats('g001').locked).toBe(2)

    const paid = env.pay(a.id)
    expect(paid.status).toBe('completed')
    expect(paid.paidAt).toBe(env.clock)
    expect(paid.deliverables).toHaveLength(2)
    expect(paid.deliverables[0].title).toBe('第 1 份')
    expect(paid.deliverables[0].fields[0].label).toBe('兑换码')
    expect(paid.deliverables[0].fields[0].value).toMatch(/^[A-Z0-9]{4}(-[A-Z0-9]{4}){3}$/)
    const s = cardStats('g001')
    expect(s.locked).toBe(0)
    expect(s.sold).toBeGreaterThanOrEqual(2)

    // 交付的就是库存里那两条卡密，而且绑定了订单
    const sold = env.admin('GET', '/admin/cards/list', { goodsId: 'g001', status: 'sold', keyword: a.id }).list
    expect(sold).toHaveLength(2)
    expect(sold.map((c) => c.values[0]).sort()).toEqual(paid.deliverables.map((d) => d.fields[0].value).sort())

    const b = env.create('g001', 1)
    expect(stockOf('g001')).toBe(before - 3)
    env.shop('POST', '/orders/cancel', { orderId: b.id })
    expect(stockOf('g001')).toBe(before - 2)
  })

  it('库存不够时不能下单；卖完显示库存 0', () => {
    expect(stockOf('g017')).toBe(0)
    expect(expectErr(() => env.create('g017'), 409).message).toBe('商品已售罄')
    expect(stockOf('g023')).toBe(3)
    expect(expectErr(() => env.create('g023', 4), 409).message).toBe('库存不足，仅剩 3 件')
    env.create('g023', 3)
    expect(stockOf('g023')).toBe(0)
    expectErr(() => env.create('g023', 1), 409)
  })

  it('账号类卡密交付两项；固定内容人人拿同一份', () => {
    const acc = env.pay(env.create('g120').id)
    expect(acc.deliverables[0].fields.map((f) => f.label)).toEqual(['账号', '初始密码'])
    const a = env.pay(env.create('g046').id)
    const b = env.pay(env.create('g046').id)
    expect(a.deliverables[0].fields.map((f) => f.label)).toEqual(['下载链接', '提取码'])
    expect(a.deliverables).toEqual(b.deliverables)
    expect(env.shop('GET', '/goods/detail', { id: 'g046' }).stock).toBe(null) // 不限库存
  })

  it('锁定的卡密意外没了：付款后转人工，补货后从库存发货', () => {
    const o = env.create('g001')
    // 模拟锁定的卡密被别处改掉（正常接口改不了锁定中的卡密）
    env.write('cards', env.read('cards').map((c) => (c.goodsId === 'g001' ? { ...c, status: 'void' } : c)))
    const paid = env.pay(o.id)
    expect(paid.status).toBe('delivering')
    expect(paid.events.at(-1).text).toBe('卡密不足，转人工发货')
    expectErr(() => env.admin('POST', '/admin/orders/deliver', { orderId: o.id, fromStock: true }), 409)
    env.admin('POST', '/admin/cards/generate', { goodsId: 'g001', count: 3 })
    const done = env.admin('POST', '/admin/orders/deliver', { orderId: o.id, fromStock: true })
    expect(done.status).toBe('completed')
    expect(env.shop('GET', '/orders/detail', { id: o.id }).deliverables[0].fields[0].label).toBe('兑换码')
  })
})

describe('人工发货', () => {
  it('付款 → 待发货 → 后台发货 → 已完成，买家看到交付内容', () => {
    const detail = env.shop('GET', '/goods/detail', { id: 'g112' })
    expect(detail.deliverMode).toBe('manual')
    expect(detail.tags[0]).toBe('人工发货')
    expect(detail.deliverTip).toMatch(/人工/)
    const o = env.pay(env.create('g112').id)
    expect(o.status).toBe('delivering')
    expect(o.deliverables).toEqual([])
    expect(o.canRefund).toBe(true)

    expectErr(() => env.admin('POST', '/admin/orders/deliver', { orderId: o.id, groups: [] }), 400)
    expectErr(
      () => env.admin('POST', '/admin/orders/deliver', { orderId: o.id, groups: [{ fields: [{ label: '域名', value: '' }] }] }),
      400,
    )
    const groups = [{ fields: [{ label: '域名', value: 'demo.example.com' }, { label: '管理账号', value: 'admin@demo' }] }]
    expect(env.admin('POST', '/admin/orders/deliver', { orderId: o.id, groups }).status).toBe('completed')
    const mine = env.shop('GET', '/orders/detail', { id: o.id })
    expect(mine.status).toBe('completed')
    expect(mine.deliverables[0].fields[0]).toEqual({ label: '域名', value: 'demo.example.com' })
    // 已完成的不能再发货
    expectErr(() => env.admin('POST', '/admin/orders/deliver', { orderId: o.id, groups }), 409)
  })
})

describe('退款', () => {
  it('申请 → 退款中 → 同意 → 已退款；已退款是终态', () => {
    const o = env.pay(env.create().id)
    expectErr(() => env.shop('POST', '/orders/cancel', { orderId: o.id }), 409) // 已完成不能取消
    const r = env.shop('POST', '/orders/refund', { orderId: o.id, reason: '买错了' })
    expect(r.status).toBe('refunding')
    expect(r.refundReason).toBe('买错了')
    expect(r.canRefund).toBe(false)
    expectErr(() => env.shop('POST', '/orders/refund', { orderId: o.id }), 409) // 不能重复申请
    const done = env.admin('POST', '/admin/orders/review', { orderId: o.id, approve: true })
    expect(done.status).toBe('refunded')
    expect(done.refundedAt).toBe(env.clock)
    expectErr(() => env.shop('POST', '/orders/refund', { orderId: o.id }), 409)
    expectErr(() => env.pay(o.id), 409)
    expectErr(() => env.admin('POST', '/admin/orders/review', { orderId: o.id, approve: true }), 409)
  })

  it('拒绝要填原因，买家看得到；订单回到申请前的状态，还能再申请', () => {
    const o = env.pay(env.create().id)
    env.shop('POST', '/orders/refund', { orderId: o.id })
    expectErr(() => env.admin('POST', '/admin/orders/review', { orderId: o.id, approve: false, reason: ' ' }), 400)
    env.admin('POST', '/admin/orders/review', { orderId: o.id, approve: false, reason: '兑换码已使用' })
    const back = env.shop('GET', '/orders/detail', { id: o.id })
    expect(back.status).toBe('completed')
    expect(back.refundRejectReason).toBe('兑换码已使用')
    expect(back.canRefund).toBe(true)
    // 再次申请会清掉上次的拒绝原因
    expect(env.shop('POST', '/orders/refund', { orderId: o.id }).refundRejectReason).toBe('')
  })

  it('待发货的订单申请退款，撤销后回到待发货', () => {
    const o = env.pay(env.create('g113').id)
    env.shop('POST', '/orders/refund', { orderId: o.id, reason: '不想等了' })
    const back = env.shop('POST', '/orders/refund-cancel', { orderId: o.id })
    expect(back.status).toBe('delivering')
    expectErr(() => env.shop('POST', '/orders/refund-cancel', { orderId: o.id }), 409)
  })

  it('已完成的订单付款 7 天内可退，过期不能退；待发货不受期限限制', () => {
    const a = env.pay(env.create().id)
    const b = env.pay(env.create('g114').id)
    env.clock += 7 * DAY
    expect(env.shop('GET', '/orders/detail', { id: a.id }).canRefund).toBe(true)
    env.clock += 1
    expect(env.shop('GET', '/orders/detail', { id: a.id }).canRefund).toBe(false)
    expect(expectErr(() => env.shop('POST', '/orders/refund', { orderId: a.id }), 409).message).toMatch(/退款期限/)
    expect(env.shop('POST', '/orders/refund', { orderId: b.id }).status).toBe('refunding')
  })

  it('关闭退款后不能申请；后台仍可直接退款', () => {
    const o = env.pay(env.create().id)
    env.admin('POST', '/admin/settings', { refundEnabled: false })
    expect(env.shop('GET', '/orders/detail', { id: o.id }).canRefund).toBe(false)
    expectErr(() => env.shop('POST', '/orders/refund', { orderId: o.id }), 409)
    const r = env.admin('POST', '/admin/orders/refund', { orderId: o.id, reason: '客服协商退款' })
    expect(r.status).toBe('refunded')
    expect(r.refundReason).toBe('客服协商退款')
  })

  it('退款后销量扣回，卡密仍记为已售', () => {
    const sales = () => env.admin('GET', '/admin/goods/detail', { id: 'g003' }).sales
    const before = sales()
    const o = env.pay(env.create('g003', 2).id)
    expect(sales()).toBe(before + 2)
    const sold = cardStats('g003').sold
    env.admin('POST', '/admin/orders/refund', { orderId: o.id })
    expect(sales()).toBe(before)
    expect(cardStats('g003').sold).toBe(sold)
  })
})

describe('状态检查', () => {
  it('非法跳转返回 409', () => {
    const o = env.create()
    expectErr(() => env.shop('POST', '/orders/refund', { orderId: o.id }), 409) // 待付款不能退款
    expectErr(() => env.admin('POST', '/admin/orders/deliver', { orderId: o.id, groups: [] }), 409)
    expectErr(() => env.admin('POST', '/admin/orders/refund', { orderId: o.id }), 409)
    env.pay(o.id)
    expectErr(() => env.pay(o.id), 409) // 重复支付
    expectErr(() => env.admin('POST', '/admin/orders/cancel', { orderId: o.id }), 409)
    expectErr(() => env.shop('POST', '/orders/refund-cancel', { orderId: o.id }), 409)
  })

  it('订单不存在返回 404；别人的订单也当不存在', () => {
    expectErr(() => env.pay('x'), 404)
    expectErr(() => env.shop('GET', '/orders/detail', { id: 'x' }), 404)
    const someoneElse = env.admin('GET', '/admin/orders/list', { status: 'completed', size: 1 }).list[0]
    expect(someoneElse.userId).not.toBe('10001')
    expectErr(() => env.shop('GET', '/orders/detail', { id: someoneElse.id }), 404)
    expectErr(() => env.shop('POST', '/orders/refund', { orderId: someoneElse.id }), 404)
  })

  it('后台取消待付款订单，放回卡密', () => {
    const before = stockOf('g004')
    const o = env.create('g004')
    const c = env.admin('POST', '/admin/orders/cancel', { orderId: o.id, reason: '买家要求取消' })
    expect(c.status).toBe('cancelled')
    expect(c.cancelReason).toBe('买家要求取消')
    expect(stockOf('g004')).toBe(before)
  })
})

describe('超时', () => {
  it('差 1 毫秒到期还能付；到期后读订单即变已取消，卡密放回，再付被拒', () => {
    const a = env.create()
    const before = stockOf('g002')
    const b = env.create('g002')
    env.clock += PAY_TIMEOUT_MS - 1
    expect(env.pay(a.id).status).toBe('completed')
    env.clock += 1
    const got = env.shop('GET', '/orders/detail', { id: b.id })
    expect(got.status).toBe('cancelled')
    expect(got.cancelReason).toMatch(/超时/)
    expect(got.cancelledAt).toBe(b.expireAt)
    expect(stockOf('g002')).toBe(before)
    expectErr(() => env.pay(b.id), 409)
  })
})

describe('列表与统计', () => {
  it('只看自己的订单：按状态筛选、按时间倒序、分页', () => {
    const ids = []
    for (let i = 0; i < 12; i++) {
      env.clock += 1000
      ids.push(env.create(`g00${(i % 9) + 1}`).id)
    }
    env.pay(ids[0])
    env.pay(ids[1])
    env.shop('POST', '/orders/refund', { orderId: ids[1] })
    env.shop('POST', '/orders/cancel', { orderId: ids[2] })

    const p1 = env.shop('GET', '/orders/list', { status: 'all', page: 1, size: 10 })
    expect(p1.total).toBe(12)
    expect(p1.list).toHaveLength(10)
    expect(p1.hasMore).toBe(true)
    expect(p1.list[0].id).toBe(ids[11]) // 最新的在前
    const p2 = env.shop('GET', '/orders/list', { status: 'all', page: 2, size: 10 })
    expect(p2.list).toHaveLength(2)
    expect(p2.hasMore).toBe(false)

    expect(env.shop('GET', '/orders/list', { status: 'pending' }).total).toBe(9)
    expect(env.shop('GET', '/orders/list', { status: 'completed' }).list.map((o) => o.id)).toEqual([ids[0]])
    expect(env.shop('GET', '/orders/list', { status: 'aftersale' }).list.map((o) => o.id)).toEqual([ids[1]])
    expect(env.shop('GET', '/orders/counts')).toEqual({
      all: 12,
      pending: 9,
      dispatching: 0,
      assigned: 0,
      awaitingStart: 0,
      serving: 0,
      confirming: 0,
      delivering: 0,
      completed: 1,
      refunding: 1,
      refunded: 0,
      cancelled: 1,
      ongoing: 0, // 待发货 + 服务单的五个状态
      aftersale: 1,
    })
  })

  it('订单落在存储里，重新创建服务（= 刷新页面）后还在；重置后清空', () => {
    const o = env.create()
    env.api = env.make()
    expect(env.shop('GET', '/orders/detail', { id: o.id }).status).toBe('pending')
    env.shop('POST', '/dev/reset')
    expect(env.shop('GET', '/orders/counts').all).toBe(0)
  })

  it('返回的是副本，改它不影响存储', () => {
    const o = env.create()
    o.status = 'completed'
    expect(env.shop('GET', '/orders/detail', { id: o.id }).status).toBe('pending')
  })
})

describe('个人信息', () => {
  it('能改昵称等字段，id 不可改，非法值拒绝', () => {
    const p = env.shop('POST', '/user/profile', { nickname: '  阿星 ', phone: '13800000000', id: 'hack', status: 'disabled' })
    expect(p.nickname).toBe('阿星')
    expect(p.phone).toBe('13800000000')
    expect(p.id).toBe('10001')
    expectErr(() => env.shop('POST', '/user/profile', { nickname: '' }), 400)
    expectErr(() => env.shop('POST', '/user/profile', { phone: '123' }), 400)
    expectErr(() => env.shop('POST', '/user/profile', { email: 'a@b' }), 400)
    expectErr(() => env.shop('POST', '/user/profile', { nickname: '一二三四五六七八九十十一十' }), 400)
    expect(env.shop('GET', '/user/profile').nickname).toBe('阿星')
    env.create() // 改资料时传 status 不会把自己禁掉
  })

  it('被后台禁止下单后提交订单报 403，恢复后可以下单', () => {
    env.admin('POST', '/admin/users/status', { id: '10001', status: 'disabled' })
    expect(expectErr(() => env.create(), 403).message).toBe('账号已被限制下单，请联系客服')
    env.admin('POST', '/admin/users/status', { id: '10001', status: 'active' })
    expect(env.create().status).toBe('pending')
  })

  it('资料里带 VIP 等级，买东西后累计消费跟着涨、退款后扣回', () => {
    expect(env.shop('GET', '/user/profile').vip).toMatchObject({ level: 0, spent: 0, nextName: 'VIP1', need: 300000 })
    const o = env.pay(env.create('g001', 2).id)
    const vip = env.shop('GET', '/user/profile').vip
    expect(vip.spent).toBe(o.amount)
    expect(vip.level).toBe([300000, 500000, 1000000, 2000000, 5000000, 8000000].filter((min) => o.amount >= min).length)
    env.admin('POST', '/admin/orders/refund', { orderId: o.id })
    expect(env.shop('GET', '/user/profile').vip.spent).toBe(0)
  })
})

describe('商品与店铺', () => {
  it('120 件商品、8 个分类，推荐流分页拼起来不重不漏', () => {
    expect(env.shop('GET', '/categories')).toHaveLength(8)
    const seen = []
    let page = 1
    let res
    do {
      res = env.shop('GET', '/goods/feed', { page, size: 10 })
      seen.push(...res.list.map((g) => g.id))
      page += 1
    } while (res.hasMore)
    expect(seen).toHaveLength(120)
    expect(new Set(seen).size).toBe(120)
  })

  it('分类流只含该分类', () => {
    const res = env.shop('GET', '/goods/feed', { categoryId: 'c3', page: 1, size: 50 })
    expect(res.total).toBe(15)
    expect(res.list.every((g) => g.categoryId === 'c3')).toBe(true)
  })

  it('商品数据跨实例稳定（固定种子）', () => {
    const a = env.shop('GET', '/goods/feed', { page: 1 }).list.map((g) => [g.id, g.price, g.image.h])
    const other = setup()
    const b = other.shop('GET', '/goods/feed', { page: 1 }).list.map((g) => [g.id, g.price, g.image.h])
    expect(a).toEqual(b)
  })

  it('卡片带交付标签和库存；图片是能直接用的地址', () => {
    const card = env.shop('GET', '/goods/feed', { categoryId: 'c1', size: 1 }).list[0]
    expect(card.tags[0]).toBe('自动发货')
    expect(card.stock).toBeGreaterThan(0)
    expect(card.image.url).toMatch(/^data:image\/svg\+xml/)
    expect(card.image.w).toBeGreaterThan(0)
    const banners = env.shop('GET', '/banners')
    expect(banners.length).toBeGreaterThan(0)
    expect(banners[0].image).toMatch(/^data:image\/svg\+xml/)
  })

  it('店铺信息来自设置', () => {
    env.admin('POST', '/admin/settings', { shopName: '星星小铺', notice: '' })
    expect(env.shop('GET', '/shop/info')).toMatchObject({ shopName: '星星小铺', notice: '', refundDays: 7 })
  })
})
