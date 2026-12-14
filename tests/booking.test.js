import { describe, expect, it } from 'vitest'
import { ERR } from '../src/api/errors.js'
import { buyerVip } from '../src/mock/booking.js'
import { expectErr, setup, setupDemoServices } from './helpers.js'

// 用当地时间跨日、跨周。消费额和订单金额均为分。
const sunday = new Date(2026, 10, 22, 12).getTime()
const thresholds = [300000, 500000, 1000000, 2000000, 5000000, 8000000]
const paid = (amount, paidAt = sunday) => ({
  userId: '10001', status: 'completed', goods: { id: 'history' }, quantity: 1, amount, createdAt: paidAt, paidAt,
})

function fixture(level = 0) {
  const env = setup({ catalog: 'new' })
  env.clock = sunday
  env.shop('GET', '/shop/info')
  // 保留正式目录和员工，仅替换随机历史订单，使每档都从精确门槛开始。
  env.write('orders', level ? [paid(thresholds[level - 1])] : [])
  env.vip = () => env.shop('GET', '/user/profile').vip
  env.detail = (id) => env.shop('GET', '/goods/detail', { id })
  env.option = (id, optionId) => env.detail(id).options.find((o) => o.id === optionId)
  env.book = (id, optionId, extra = {}) => env.create(id, 1, { optionId, ...extra })
  env.cancel = (orderId) => env.shop('POST', '/orders/cancel', { orderId })
  env.edit = (id, patch) => {
    const g = env.admin('GET', '/admin/goods/detail', { id })
    return env.admin('POST', '/admin/goods/save', { ...g, ...patch })
  }
  env.perks = (familyIds = [], birthday = '') =>
    env.admin('POST', '/admin/users/perks', { id: '10001', familyIds, birthday })
  return env
}

describe('会员报价和实际下单', () => {
  // 等级、绝密趣味折扣、机密趣味折扣、118 体验总次数、268 每周体验次数（0 为不限）
  it.each([
    [0, 100, 100, 1, 1],
    [1, 97, 100, 2, 1],
    [2, 97, 100, 3, 1],
    [3, 95, 100, 5, 1],
    [4, 95, 100, 1, 2],
    [5, 100, 97, 1, 0],
    [6, 100, 97, 1, 0],
  ])('等级 %i 的门槛、趣味折扣和体验次数与权益表一致', (level, top, secret, limit, weeklyLimit) => {
    const env = fixture(level)
    const spent = thresholds[level - 1] || 0
    expect(env.vip()).toMatchObject({
      level, name: level ? `VIP${level}` : '普通', thresholds, spent,
      need: level === 6 ? 0 : thresholds[level] - spent,
    })
    expect(env.option('top-02', 'p01').rate).toBe(top)
    expect(env.option('secret-02', 'p01').rate).toBe(secret)
    expect(env.option('top-01', 'p01')).toMatchObject({ price: 11800, limit, rate: 100 })
    expect(env.option('top-01', 'p02')).toMatchObject({ price: 13800, weeklyLimit: 1, rate: 100 })
    expect(env.option('top-01', 'p03')).toMatchObject({ price: 26800, weeklyLimit, rate: 100 })
    expect(env.option('peak-01', 'p01').rate).toBe(100)
    if (level) {
      env.write('orders', [paid(spent - 1)])
      expect(env.vip()).toMatchObject({ level: level - 1, need: 1 })
    }
  })

  it('活跃看上月或当月的单月实付，排除之前月份、已退款、未支付和其他买家', () => {
    const now = new Date(2027, 0, 12).getTime()
    const december = new Date(2026, 11, 1).getTime()
    const vip = (...orders) => buyerVip(orders, '10001', { vipThresholds: thresholds }, now)
    expect(vip(paid(50000, december - 1), paid(49999, december), paid(1, now),
      { ...paid(50000, now), status: 'refunded' }, { ...paid(50000, now), status: 'pending' },
      { ...paid(50000, now), userId: '10002' })).toMatchObject({ active: false, spent: 100000 })
    expect(vip(paid(50000, december)).active).toBe(true)
    expect(vip(paid(49999, now - 1), paid(1, now)).active).toBe(true)
  })

  it('只有管理员能设置生日和小窝，按实际等级校验人数和员工身份', () => {
    const env = fixture(1)
    const [first, second, third] = ['dashou1', 'dashou2', 'dashou3'].map((name) => env.staffOf(name).id)
    const patch = { id: '10001', birthday: '02-29', familyIds: [first, second] }
    const cs = env.as('kefu1')
    expectErr(() => cs('POST', '/admin/users/perks', patch), ERR.FORBIDDEN)
    expectErr(() => env.perks([env.staffOf('kefu1').id]), ERR.BAD_REQUEST)
    expectErr(() => env.perks([], '02-30'), ERR.BAD_REQUEST)
    expectErr(() => env.admin('POST', '/admin/users/perks', {
      ...patch, familyIds: [first, second, third], vipLevel: 6,
    }), ERR.BAD_REQUEST)
    expect(env.perks([first, second, first], '02-29')).toEqual(patch)
    env.shop('POST', '/user/profile', { birthday: '11-22', familyIds: [third] })
    expect(env.admin('GET', '/admin/users/perks', { id: '10001' })).toEqual(patch)
  })

  it('待付款即占用本周趣味折扣，跨商品共享，取消释放，周一恢复', () => {
    const env = fixture(3)
    const first = env.book('top-02', 'p01', { expectedAmount: 44460 })
    expect(first.goods).toMatchObject({ basePrice: 46800, rate: 95, weeklyBenefit: true, benefit: '每周趣味单' })
    expect(env.vip()).toMatchObject({ weeklyUsed: true, spent: 1000000 })
    expect(env.option('top-03', 'p01').rate).toBe(100)
    expectErr(() => env.book('top-03', 'p01', { expectedAmount: 40660 }), ERR.STATE)
    const regular = env.book('top-03', 'p01')
    expect(regular).toMatchObject({ amount: 42800, goods: { weeklyBenefit: false } })
    env.cancel(first.id)
    expect(env.vip().weeklyUsed).toBe(false)
    expect(env.book('top-03', 'p01').amount).toBe(40660)
    env.clock = new Date(2026, 10, 23).getTime() - 1
    expect(env.option('top-02', 'p01').rate).toBe(100)
    env.clock++
    expect(env.option('top-02', 'p01').rate).toBe(95)
  })

  it.each([[1, 95], [2, 93]])('VIP%i 的生日优惠只用于当日绝密全价单，不叠加小窝优惠', (level, rate) => {
    const env = fixture(level)
    const id = env.staffOf('dashou1').id
    env.perks([id], '11-22')
    const o = env.book('top-01', 'p04', { preferredBoosterId: id })
    expect(o).toMatchObject({ amount: 168 * rate, goods: { benefit: '生日福利', rate } })
    expect(env.option('secret-01', 'p03').rate).toBe(100)
    expect(env.option('top-01', 'p01').rate).toBe(100)
    env.clock = new Date(2026, 10, 23).getTime()
    expect(env.book('top-01', 'p04').amount).toBe(16800)
  })

  it.each([
    [2, 'top-01', 'p04', 168, 97],
    [3, 'top-01', 'p04', 168, 95],
    [4, 'secret-01', 'p03', 88, 97],
  ])('VIP%i 只在对应玩法选中小窝打手时享受优惠', (level, id, optionId, yuan, rate) => {
    const env = fixture(level)
    const member = env.staffOf(level === 4 ? 'dashou2' : 'dashou5')
    env.perks([member.id])
    const [first, other] = env.detail(id).boosters
    const preferred = { id: member.id, name: member.name, family: true }
    expect(first).toEqual({ ...preferred, rank: level === 4 ? 'PRO' : '技术S' })
    expect(env.book(id, optionId, { preferredBoosterId: other.id, family: true }).amount).toBe(yuan * 100)
    expect(env.book(id, optionId, { preferredBoosterId: first.id })).toMatchObject({
      amount: yuan * rate, goods: { benefit: '小窝打手', rate }, preferredBooster: preferred,
    })
    expect(env.option(level === 4 ? 'top-01' : 'secret-01', 'p04')).not.toHaveProperty('familyRate')
  })

  it('任一意向打手在小窝即可享受优惠，两人都在时仍只打一次折', () => {
    const env = fixture(3)
    const pair = ['dashou5', 'dashou1'].map((name) => env.staffOf(name).id)
    const book = () => env.book('top-01', 'p04', { preferredBoosterIds: pair })
    expect(book().amount).toBe(16800)
    for (const members of [[pair[0]], [pair[1]], pair]) {
      env.perks(members)
      const order = book()
      expect(order).toMatchObject({ amount: 15960, goods: { basePrice: 16800, rate: 95, benefit: '小窝打手' } })
      expect(order.preferredBoosters.map((b) => [b.id, b.family])).toEqual(pair.map((id) => [id, members.includes(id)]))
    }
  })

  it.each([[5, 97], [6, 95]])('VIP%i 绝密全价单无需指定打手，机密每周福利独立使用', (level, rate) => {
    const env = fixture(level)
    expect(env.book('top-01', 'p04')).toMatchObject({ amount: 168 * rate, goods: { benefit: '绝密全价单' } })
    expect(env.book('secret-01', 'p03').amount).toBe(8800)
    expect(env.book('secret-02', 'p01').amount).toBe(17266)
    expect(env.option('secret-03', 'p01').rate).toBe(100)
    expect(env.book('top-01', 'p04').amount).toBe(168 * rate)
    env.edit('top-01', { vipDiscount: false })
    expect(env.book('top-01', 'p04').amount).toBe(16800)
  })
})

describe('商品和档位限购', () => {
  it('商品与档位取更高的会员门槛，商品限购按跨档的购买数量计算，取消后恢复', () => {
    const env = fixture(1)
    const id = 'peak-01'
    const { options } = env.admin('GET', '/admin/goods/detail', { id })
    env.edit(id, { minVip: 2, userLimit: 3, options: [options[0], { ...options[1], minVip: 3 }, options[2]] })
    expect(env.option(id, 'p01')).toMatchObject({ minVip: 2, max: 0 })
    expectErr(() => env.book(id, 'p01', { vipLevel: 6 }), ERR.STATE)
    env.write('orders', [paid(500000)])
    expect(env.option(id, 'p02')).toMatchObject({ minVip: 3, max: 0 })
    expectErr(() => env.book(id, 'p02'), ERR.STATE)
    const first = env.create(id, 2, { optionId: 'p01' })
    expect(env.option(id, 'p03').max).toBe(1)
    expectErr(() => env.create(id, 2, { optionId: 'p03' }), ERR.STATE)
    env.book(id, 'p03')
    expectErr(() => env.book(id, 'p01'), ERR.STATE)
    env.cancel(first.id)
    expect(env.option(id, 'p03').max).toBe(2)
  })

  it('机密每人一次与每日一次分开核算，跨日只重置日限额', () => {
    const env = fixture()
    const id = 'secret-01'
    env.clock = new Date(2026, 10, 21, 23, 59, 59, 999).getTime()
    const first = env.book(id, 'p01')
    env.book(id, 'p02')
    expectErr(() => env.book(id, 'p02'), ERR.STATE)
    env.clock++
    expect(env.book(id, 'p02').amount).toBe(9800)
    expectErr(() => env.book(id, 'p01'), ERR.STATE)
    env.cancel(first.id)
    expect(env.book(id, 'p01').amount).toBe(5000)
  })

  it('VIP1 首单体验可用两次，后台改名、调价、重排和跨周不清零', () => {
    const env = fixture(1)
    const id = 'top-01'
    env.book(id, 'p01')
    const { options } = env.admin('GET', '/admin/goods/detail', { id })
    const [first, ...rest] = options
    env.edit(id, { options: [...rest, { ...first, label: '新体验', price: 12000 }] })
    expect(env.book(id, 'p01').amount).toBe(12000)
    env.clock = new Date(2026, 10, 23).getTime()
    expectErr(() => env.book(id, 'p01'), ERR.STATE)
  })

  it('VIP4 每周两次 268 体验，138 体验仍限一次，周一零点恢复', () => {
    const env = fixture(4)
    env.book('top-01', 'p02')
    env.book('top-01', 'p03')
    env.book('top-01', 'p03')
    for (const id of ['p02', 'p03']) expectErr(() => env.book('top-01', id), ERR.STATE)
    env.clock = new Date(2026, 10, 23).getTime()
    for (const id of ['p02', 'p03']) expect(env.option('top-01', id).max).toBe(1)
  })
})

describe('预约、打手选择和暂停支付', () => {
  it('拒绝重复及超过两人的意向，第二人不可接单时整笔预约失败', () => {
    const env = fixture()
    const [first, busy, disabled] = ['dashou1', 'dashou2', 'dashou4'].map((name) => env.staffOf(name))
    const book = (preferredBoosterIds) => env.book('secret-01', 'p03', { preferredBoosterIds })
    expectErr(() => book(first.id), ERR.BAD_REQUEST)
    expectErr(() => book([first.id, first.id]), ERR.BAD_REQUEST)
    expectErr(() => book([first.id, busy.id, disabled.id]), ERR.BAD_REQUEST)
    expectErr(() => env.book('secret-01', 'p03', { preferredBoosterId: busy.id, preferredBoosterIds: [first.id] }), ERR.BAD_REQUEST)
    expect(env.read('orders')).toEqual([])
    env.admin('POST', '/admin/staff/status', { id: disabled.id, status: 'disabled' })
    const active = Array.from({ length: busy.maxActive }, () => ({
      userId: '10002', boosterId: busy.id, status: 'serving', goods: { id: 'other' },
    }))
    env.write('orders', active)
    expect(env.detail('secret-01').boosters.map((b) => b.id)).toContain(first.id)
    for (const second of [busy.id, disabled.id, env.staffOf('dashou5').id, env.staffOf('dashou6').id, env.staffOf('kefu1').id, 'missing']) {
      expectErr(() => book([first.id, second]), ERR.STATE)
    }
    expect(env.read('orders')).toEqual(active)
  })

  it('不接受不存在的档位、客服、休息、停用、未开通玩法及满单的打手', () => {
    const env = fixture()
    const id = 'top-01'
    const { id: busy, maxActive } = env.staffOf('dashou1')
    const disabled = env.staffOf('dashou5').id
    expect(env.detail(id).boosters.map((b) => b.id)).toContain(busy)
    env.admin('POST', '/admin/staff/status', { id: disabled, status: 'disabled' })
    env.write('orders', Array.from({ length: maxActive }, (_, i) => ({
      userId: '10002', boosterId: busy, status: i ? 'serving' : 'refunding', refundFrom: 'serving', goods: { id: 'other' },
    })))
    const offered = env.detail(id).boosters.map((b) => b.id)
    for (const name of ['kefu1', 'dashou2', 'dashou3', 'dashou5', 'dashou1']) {
      const preferredBoosterId = env.staffOf(name).id
      expect(offered).not.toContain(preferredBoosterId)
      expectErr(() => env.book(id, 'p04', { preferredBoosterId }), ERR.STATE)
    }
    expectErr(() => env.book(id, 'p04', { preferredBoosterId: 'unknown' }), ERR.STATE)
    expectErr(() => env.book(id, 'unknown'), ERR.STATE)
    expectErr(() => env.create(id, 1), ERR.STATE)
    expect(env.book(id, 'p04').preferredBooster).toBeNull()
  })

  it('以提交时的价格为准，拒绝过时报价，已下单的金额、档位和意向打手保留快照', () => {
    const env = fixture(3)
    const id = 'top-01'
    const member = env.staffOf('dashou1')
    env.perks([member.id])
    const preferredBoosterId = member.id
    const before = env.book(id, 'p04', { preferredBoosterId, price: 1, amount: 1, rate: 1, expectedAmount: 15960 })
    expect(before).toMatchObject({
      amount: 15960, preferredBooster: { id: member.id, name: member.name, family: true },
      goods: { optionId: 'p04', optionGroup: '常驻单', optionLabel: '688W', price: 15960, basePrice: 16800, vipLevel: 3 },
    })
    const g = env.admin('GET', '/admin/goods/detail', { id })
    env.edit(id, { title: '新名称', options: g.options.map((o) => o.id === 'p04' ? { ...o, label: '新档位', price: 10010 } : o) })
    expectErr(() => env.book(id, 'p04', { preferredBoosterId, expectedAmount: before.amount }), ERR.STATE)
    expect(env.book(id, 'p04', { preferredBoosterId }).amount).toBe(9510)
    env.perks([])
    expect(env.shop('GET', '/orders/detail', { id: before.id })).toMatchObject({
      amount: 15960, preferredBooster: before.preferredBooster, goods: before.goods,
    })
    expect(env.admin('GET', '/admin/orders/detail', { id: before.id })).toMatchObject({ boosterId: '', preferredBooster: before.preferredBooster })
  })

  it('多档位服务下单直接待派，客户端无法开启支付，未开始不计消费、销量或排班', () => {
    const env = fixture()
    const { sales, boosters } = env.detail('peak-01')
    const order = env.create('peak-01', 3, { optionId: 'p01', deferPayment: false, preferredBoosterId: boosters[0].id })
    expect(order).toMatchObject({ amount: 10500, status: 'dispatching', offlineService: true, paidAt: null, expireAt: null })
    env.clock = new Date(2027, 1, 1).getTime()
    expectErr(() => env.pay(order.id), ERR.STATE)
    expect(env.shop('GET', '/orders/detail', { id: order.id })).toMatchObject({ status: 'dispatching', paidAt: null })
    expect(env.detail('peak-01')).toMatchObject({ sales, boosters, vip: { spent: 0 } })
    expect(env.cancel(order.id).status).toBe('cancelled')
  })

  it('单价服务显式预约时同样不能支付或超时，仍校验下单资料', () => {
    const env = setupDemoServices()
    expectErr(() => env.create('g1010', 1, { deferPayment: true }), ERR.BAD_REQUEST)
    const order = env.create('g1010', 1, { deferPayment: true, form: ['PC 国服', '买家', '联系演示'] })
    env.clock += 3600000
    expectErr(() => env.pay(order.id), ERR.STATE)
    expect(env.shop('POST', '/orders/cancel', { orderId: order.id }).status).toBe('cancelled')
  })
})
