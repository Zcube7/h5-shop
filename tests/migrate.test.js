// 加后台之前的旧数据（只有 h5shop:orders 和 h5shop:profile）打开后能保留
import { describe, expect, it } from 'vitest'
import { PREFIX } from '../src/mock/db.js'
import { demoTimeline } from '../src/mock/demo.js'
import { SCHEMA } from '../src/mock/migrate.js'
import { buildDemoServices } from '../src/mock/seed.js'
import { DAY, MINUTE } from '../src/mock/util.js'
import { setup } from './helpers.js'

function withV9History() {
  const env = setup({ catalog: 'new' })
  env.admin('GET', '/admin/me')
  const { users, orders, images } = demoTimeline(env.clock)
  const ids = new Set(env.read('goods').map((g) => g.id))
  for (const o of orders) if (!ids.has(o.goods.id)) o.goods.retired = true
  env.write('users', users)
  env.write('orders', orders)
  env.write('images', images)
  env.upgrade = () => {
    env.write('schema', 9)
    env.clock += DAY
    env.api = env.make()
    env.admin('GET', '/admin/me')
    return env.read('orders')
  }
  return env
}

describe('旧版后台示例清理', () => {
  it('v9 移除原样示例及其买家和截图，重开不再补示例，保留商品、销量、员工和登录', () => {
    const env = withV9History()
    const me = env.read('users').find((u) => u.id === '10001')
    const staff = env.read('staff')
    expect(env.read('orders').some((o) => o.userId === me.id)).toBe(true)
    expect(env.read('images').length).toBeGreaterThan(0)
    const goods = env.read('goods')
    const secret = goods.find((g) => g.id === 'secret-01')
    secret.title = '机密新价目表'
    secret.image = { url: 'data:image/png;base64,AA', w: 200, h: 200 }
    secret.options.find((p) => p.id === 'p04').price = 12345
    goods.find((g) => g.id === 'top-02').status = 'off'
    env.write('goods', goods)
    const categories = env.read('categories')
    categories.find((c) => c.id === 'df-trio').visible = false
    env.write('categories', categories)
    expect(env.upgrade()).toEqual([])
    expect(env.read('images')).toEqual([])
    expect(env.read('users')).toEqual([me])
    expect(env.read('staff')).toEqual(staff)
    expect(env.read('goods')).toEqual(goods)
    expect(env.read('categories')).toEqual(categories)
    expect(env.read('schema')).toBe(SCHEMA)
    env.api = env.make()
    expect(env.admin('GET', '/admin/orders/list').total).toBe(0)
    expect(env.shop('GET', '/orders/counts').all).toBe(0)
    expect(env.read('users')).toEqual([me])
    expect(env.read('images')).toEqual([])
  })

  it('保留自行下的单、人工修改的订单和报单截图，也保留已有的小家庭', () => {
    const env = withV9History()
    env.create('secret-01', 1, { optionId: 'p03', deferPayment: true })
    const before = env.read('orders')
    const mine = before.find((o) => o.offlineService)
    const edited = before.find((o) => o.status === 'dispatching' && o !== mine)
    edited.adminRemark = '客服已联系'
    env.write('orders', before)
    const images = env.read('images')
    const screenshot = images[0]
    screenshot.image = { url: 'data:image/png;base64,AA' }
    env.write('images', images)
    const users = env.read('users')
    const profile = users.find((u) => u.id === '10001')
    Object.assign(profile, { nickname: '老顾客', familyIds: ['s4', 's6'], familyLockedCount: 2, familyLockedAt: env.clock })
    env.write('users', users)
    const reported = before.find((o) => o.id === screenshot.orderId)
    const after = env.upgrade()
    expect(after).toHaveLength(3)
    expect(after).toEqual(expect.arrayContaining([mine, edited, reported]))
    expect(env.read('images')).toEqual(images.filter((m) => m.orderId === reported.id))
    const buyers = new Set([profile.id, edited.userId, reported.userId])
    expect(env.read('users')).toEqual(users.filter((u) => buyers.has(u.id)))
    expect(env.shop('GET', '/orders/counts').all).toBe(1)
  })
})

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

// v4 / v5 是计价服务，v6 改了绝密，v7 增加了机密海报。
function oldCatalog(env, version) {
  const goods = buildDemoServices(env.clock - 200 * DAY)
  const posters = env.read('goods').filter((g) => g.poster)
  const old = (source, id, categoryId, title, price) => ({
    ...goods.find((g) => g.id === source), id, categoryId, title, price,
  })
  if (version < 7) {
    goods.push(
      old('g1010', 'g1001', 'df-secret', '机密 · 跑刀陪玩', 3200),
      old('g1011', 'g1002', 'df-secret', '机密 · 组队护航', 2800),
      old('g1012', 'g1003', 'df-secret', '机密 · 新手教学', 5800),
    )
  } else goods.push(...posters.filter((g) => g.categoryId === 'df-secret'))
  if (version < 6) {
    goods.push(
      old('g1007', 'g1004', 'df-top', '绝密 · 组队陪玩', 4800),
      old('g1011', 'g1005', 'df-top', '绝密 · 组队护航', 3800),
      old('g1012', 'g1006', 'df-top', '绝密 · 对局复盘', 6800),
    )
  } else goods.push(...posters.filter((g) => g.categoryId === 'df-top'))
  return goods
}

function expectPosters(goods) {
  expect(goods.filter((g) => g.poster && g.categoryId === 'df-secret')).toHaveLength(29)
  expect(goods.filter((g) => g.poster && g.categoryId === 'df-top')).toHaveLength(37)
  for (const code of ['peak', 'blast', 'trio']) {
    expect(goods.filter((g) => g.poster && g.categoryId === `df-${code}`)).toMatchObject([{ id: `${code}-01`, price: null }])
  }
  expect(new Set(goods.map((g) => g.id)).size).toBe(goods.length)
}

describe('旧数据迁移', () => {
  it('v10 未付款的陪玩预约转为待派单，保留大厅报名和旧成交记录，清理旧播报数据', () => {
    const env = setup({ catalog: 'new' })
    const order = env.create('peak-01', 1, { optionId: 'p01' })
    const orders = env.read('orders')
    const reservation = orders.find((o) => o.id === order.id)
    const paidAt = Date.UTC(2026, 10, 1, 0, 1)
    const paid = oldOrder('202611010800003333', 'completed', {
      userId: reservation.userId, goods: reservation.goods, amount: reservation.amount, paidAt, deliveredAt: paidAt + DAY,
    })
    orders.push(paid)
    const hallEntries = [{ ids: [env.staffOf('dashou1').id], at: env.clock }]
    delete reservation.offlineService
    Object.assign(reservation, {
      status: 'pending', paymentDeferred: true, releasedAt: env.clock, hallEntries, wecom: { status: 'preview' },
    })
    env.write('orders', orders)
    const goods = env.read('goods')
    const product = goods.find((g) => g.id === 'peak-01')
    delete product.offlineService
    product.deliver.form = []
    const edited = goods.find((g) => g.id === 'top-01')
    edited.updatedAt = edited.createdAt + MINUTE
    edited.deliver.form = []
    product.notice = ['请确认玩法和区服，付款后由客服安排打手。你可以在订单详情查看服务进度。', '自定义文字']
    env.write('goods', goods)
    env.write('schema', 10)
    env.api = env.make()
    const detail = env.admin('GET', '/admin/orders/detail', { id: order.id })
    expect(detail).toMatchObject({ status: 'dispatching', offlineService: true, paidAt: null, hallCount: 1 })
    expect(detail.actions).toContain('dispatch')
    const updated = env.read('orders').find((o) => o.id === order.id)
    expect(updated).toMatchObject({ releasedAt: env.clock, hallEntries })
    for (const key of ['paymentDeferred', 'wecom']) expect(updated).not.toHaveProperty(key)
    expect(env.read('orders')).toEqual([updated, paid])
    expect(env.read('goods').find((g) => g.id === 'peak-01')).toMatchObject({
      sales: product.sales, offlineService: true, notice: [expect.stringContaining('提交订单后'), '自定义文字'],
      deliver: { form: [{ label: '游戏区服' }, { label: '游戏昵称' }, { label: 'QQ / 微信', visible: 'staff' }] },
    })
    expect(env.read('goods')).toContainEqual(edited)
    expect(env.shop('GET', '/orders/detail', { id: order.id }).canCancel).toBe(true)
  })

  it('v8 为原有海报补分组价位、升级会员门槛，已定价和已换图商品不被覆盖', () => {
    const env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    const old = env.read('goods')
    for (const g of old.filter((g) => g.poster)) {
      delete g.options
      delete g.vipType
      delete g.vipDiscount
      g.deliver.form = [{ label: '游戏区服', required: true, visible: 'booster' }]
    }
    const priced = old.find((g) => g.id === 'top-02')
    priced.price = 17800
    const changed = old.find((g) => g.id === 'top-03')
    changed.images = [{ url: '/custom.png', w: 480, h: 960 }]
    env.write('goods', old)
    env.write('settings', { ...env.read('settings'), vipThresholds: [10000, 50000, 200000] })
    env.write('schema', 8)
    env.api = env.make()
    const g = env.shop('GET', '/goods/detail', { id: 'secret-01' })
    expect(g.options[0]).toMatchObject({ id: 'p01', group: '体验单', price: 5000, limit: 1 })
    expect(g.form).toEqual([
      { label: '游戏区服', required: false, visible: 'booster' },
      { label: '游戏昵称', required: false, visible: 'booster' },
      { label: 'QQ / 微信', required: false, visible: 'staff' },
    ])
    expect(env.read('settings').vipThresholds).toEqual([300000, 500000, 1000000, 2000000, 5000000, 8000000])
    expect(env.read('goods').find((g) => g.id === priced.id)).toEqual(priced)
    expect(env.read('goods').find((g) => g.id === changed.id)).toEqual(changed)
    expect(env.read('schema')).toBe(SCHEMA)
  })

  it('v4 补充两种玩法再更新五类海报，保留订单、手改价格、显隐和打手状态', () => {
    const env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    const oldIds = ['df-secret', 'df-top', 'df-peak', 'df-war']
    const categories = env.read('categories').filter((c) => oldIds.includes(c.id))
    const goods = oldCatalog(env, 4).filter((g) => oldIds.includes(g.categoryId))
    categories[1].visible = false
    goods.find((g) => g.id === 'g1010').price = 1234
    env.write('categories', categories)
    env.write('goods', goods)
    env.write('banners', env.read('banners').filter((b) => oldIds.includes(b.link.id)))
    const staff = env.read('staff')
    for (const member of staff) member.games = member.games.filter((id) => oldIds.includes(id))
    staff.find((s) => s.username === 'dashou2').online = false
    env.write('staff', staff)
    const paid = env.pay(env.create('g1010', 2).id)
    const original = env.read('orders').find((o) => o.id === paid.id)
    env.write('schema', 4)
    env.api = env.make()
    const modes = env.shop('GET', '/categories').map((c) => c.id)
    expect(modes).toEqual(['df-secret', 'df-peak', 'df-blast', 'df-trio', 'df-war'])
    expect(env.read('goods')).toHaveLength(72)
    expectPosters(env.read('goods'))
    expect(env.shop('GET', '/goods/detail', { id: 'g1010' }).price).toBe(1234)
    expect(env.read('staff').find((s) => s.username === 'dashou2')).toMatchObject({ online: false, games: expect.arrayContaining(['df-blast']) })
    expect(env.read('banners')).toHaveLength(6)
    expect(env.read('orders')).toEqual([original])
    expect(env.shop('GET', '/orders/detail', { id: paid.id })).toMatchObject({
      paidAt: paid.paidAt, amount: 2468, goods: { id: 'g1010', categoryId: 'df-war', price: 1234 },
    })
    expect(env.read('schema')).toBe(SCHEMA)
  })

  it('v5 只替换未编辑的预置商品，保留自建商品、设置及旧订单快照', () => {
    const env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    env.write('goods', oldCatalog(env, 5))
    const old = env.admin('GET', '/admin/goods/detail', { id: 'g1005' })
    env.admin('POST', '/admin/goods/save', { ...old, price: 3900 })
    const custom = env.admin('POST', '/admin/goods/save', { ...old, id: undefined, title: '店主自建服务' })
    env.write('settings', { ...env.read('settings'), shopName: '保留店名' })
    const paid = env.pay(env.create('g1004', 2).id)
    const unrelated = (g) => g.categoryId === 'df-war'
    const rest = env.read('goods').filter(unrelated)
    env.write('schema', 5)
    env.api = env.make()

    expect(env.shop('GET', '/shop/info').shopName).toBe('保留店名')
    expect(env.read('schema')).toBe(SCHEMA)
    const goods = env.read('goods')
    expect(goods.filter(unrelated)).toEqual(rest.map((g) => ({ ...g, offlineService: true })))
    expectPosters(goods)
    expect(goods.filter((g) => /^g100[1-6]$/.test(g.id)).map((g) => g.id)).toEqual(['g1005'])
    expect(env.shop('GET', '/goods/detail', { id: 'g1005' }).price).toBe(3900)
    expect(env.shop('GET', '/goods/detail', { id: custom.id }).title).toBe('店主自建服务')
    expect(env.shop('GET', '/orders/detail', { id: paid.id })).toMatchObject({
      status: paid.status, amount: paid.amount, goods: { id: 'g1004', title: '绝密 · 组队陪玩', price: 4800, retired: true },
    })
    env.api = env.make()
    env.shop('GET', '/shop/info')
    expect(env.read('goods')).toEqual(goods)
  })

  it('v6 补齐四类海报，保留绝密的编辑和删除状态、机密的商家改动及原订单', () => {
    const env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    env.write('goods', oldCatalog(env, 6))
    const edit = (id, changes) => {
      const item = env.admin('GET', '/admin/goods/detail', { id })
      return env.admin('POST', '/admin/goods/save', { ...item, ...changes })
    }
    edit('top-01', { options: [], price: 1880 })
    env.admin('POST', '/admin/goods/delete', { ids: ['top-02'] })
    edit('g1002', { subtitle: '店铺定制说明' })
    const paid = env.pay(env.create('g1001').id)
    const unpaid = env.create('g1003')
    const unchanged = (g) => g.categoryId === 'df-top' || g.categoryId === 'df-war'
    const rest = env.read('goods').filter(unchanged)
    env.write('schema', 6)
    env.api = env.make()

    const feed = env.shop('GET', '/goods/feed', { categoryId: 'df-secret', size: 50 })
    expect(feed.total).toBe(29)
    expect(feed.list.find((g) => g.id === 'g1002')?.subtitle).toBe('店铺定制说明')
    expect(env.read('schema')).toBe(SCHEMA)
    const goods = env.read('goods')
    expectPosters(goods)
    expect(goods.filter(unchanged)).toEqual(rest.map((g) => ({ ...g, offlineService: true })))
    expect(env.shop('GET', '/orders/detail', { id: paid.id })).toMatchObject({
      status: paid.status, amount: paid.amount, goods: { id: 'g1001', title: '机密 · 跑刀陪玩', price: 3200, retired: true },
    })
    expect(env.shop('GET', '/orders/detail', { id: unpaid.id })).toMatchObject({ status: 'cancelled', goods: { retired: true } })
  })

  it('v7 补齐三个玩法的海报和缺失销量，保留正销量、商家改动与历史订单', () => {
    const env = setup({ catalog: 'new' })
    env.shop('GET', '/shop/info')
    const old = oldCatalog(env, 7)
    for (const g of old) if (g.poster) g.sales = 0
    old.find((g) => g.id === 'secret-01').sales = 12345
    old.find((g) => g.id === 'g1010').sales = 54321
    env.write('goods', old)
    const edited = env.admin('GET', '/admin/goods/detail', { id: 'g1007' })
    env.admin('POST', '/admin/goods/save', { ...edited, price: 6789 })
    env.admin('POST', '/admin/goods/status', { ids: ['g1101', 'top-02'], status: 'off' })
    env.admin('POST', '/admin/goods/delete', { ids: ['g1104', 'secret-03'] })
    const paid = env.pay(env.create('g1009', 3).id)
    const pending = env.create('g1105')
    env.write('schema', 7)
    env.api = env.make()

    env.shop('GET', '/shop/info')
    expect(env.read('schema')).toBe(SCHEMA)
    const goods = env.read('goods')
    expectPosters(goods)
    const byId = new Map(goods.map((g) => [g.id, g]))
    expect(byId.get('secret-01').sales).toBe(12345)
    expect(byId.get('g1010').sales).toBe(54321)
    expect(byId.get('g1007').price).toBe(6789)
    for (const id of ['g1101', 'top-02', 'secret-17']) expect(byId.get(id).status).toBe('off')
    for (const id of ['g1104', 'secret-03']) expect(byId.get(id).deleted).toBe(true)
    for (const id of ['g1008', 'g1009', 'g1102', 'g1103', 'g1105', 'g1106']) expect(byId.has(id)).toBe(false)
    for (const g of goods.filter((g) => g.poster && !g.deleted && g.status === 'on')) {
      expect(Number.isInteger(g.sales) && g.sales > 0, g.id).toBe(true)
    }
    expect(env.shop('GET', '/orders/detail', { id: paid.id })).toMatchObject({
      status: paid.status, amount: paid.amount, goods: { id: 'g1009', price: 1500, retired: true },
    })
    expect(env.shop('GET', '/orders/detail', { id: pending.id })).toMatchObject({ status: 'cancelled', goods: { retired: true } })
    env.api = env.make()
    env.shop('GET', '/shop/info')
    expect(env.read('goods')).toEqual(goods)
  })

  it('多游戏目录升级只替换预置示例，保留买家自己下的同款订单和截图', () => {
    const env = setup({ catalog: 'new' })
    const start = env.clock - 4 * DAY
    const oldGoods = { id: 'g213', categoryId: 'c13', title: '旧版服务', deliverMode: 'service', price: 1500 }
    const service = (id, createdAt) => oldOrder(id, 'completed', {
      userId: '10001', goods: oldGoods, createdAt, paidAt: createdAt, deliveredAt: createdAt + MINUTE,
      reports: [{ at: createdAt, text: '完成', imageIds: ['old-image'] }],
    })
    env.write('schema', 3)
    env.write('settings', { shopName: '原店名' })
    env.write('users', [{ id: '10001', nickname: '老顾客' }])
    env.write('categories', [{ id: 'c13', name: '旧目录', visible: true }])
    env.write('goods', [{ id: 'g201', createdAt: start - 200 * DAY }, oldGoods])
    env.write('orders', [
      service('seed', start - 70 * MINUTE),
      service('mine', start + MINUTE),
      oldOrder('unpaid', 'pending', {
        userId: '10001', goods: oldGoods, form: [{ label: '游戏密码', visible: 'serving', value: 'example' }],
      }),
    ])
    env.write('images', [{ id: 'old-image', orderId: 'mine', image: { url: 'old.png' } }])
    expect(env.shop('GET', '/shop/info').shopName).toBe('原店名')
    expect(env.shop('GET', '/user/profile').nickname).toBe('老顾客')
    expect(env.shop('GET', '/categories').map((c) => c.id)).toEqual(['df-secret', 'df-top', 'df-peak', 'df-blast', 'df-trio', 'df-war'])
    expect(env.read('catalogV3').goods).toContainEqual(oldGoods)
    const orders = env.shop('GET', '/orders/list')
    expect(orders.list.some((o) => o.id === 'seed')).toBe(false)
    expect(env.shop('GET', '/orders/detail', { id: 'mine' })).toMatchObject({
      status: 'completed', goods: { retired: true }, report: { images: ['old.png'] },
    })
    expect(env.shop('GET', '/orders/detail', { id: 'unpaid' })).toMatchObject({
      status: 'cancelled', form: [{ value: '', cleared: true }],
    })
    env.api = env.make()
    expect(env.shop('GET', '/orders/counts').all).toBe(orders.total)
  })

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
    expect(env.read('schema')).toBe(SCHEMA)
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
