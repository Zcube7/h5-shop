// 管理后台接口：登录、商品、卡密、分类、Banner、订单、用户、设置、概览
import { beforeEach, describe, expect, it } from 'vitest'
import { DAY } from '../src/mock/util.js'
import { expectErr, setup } from './helpers.js'

let env

beforeEach(() => {
  env = setup()
})

const BOM = String.fromCharCode(0xfeff)

/** 一份能保存的商品表单（卡密发货） */
const goodsForm = (over = {}) => ({
  title: '测试商品',
  subtitle: '',
  categoryId: 'c1',
  tags: ['新品'],
  price: 1990,
  originPrice: 2990,
  limit: 5,
  sort: 999,
  status: 'on',
  image: { ph: { hue: 200, title: '测试', sub: '' }, w: 600, h: 800 },
  images: [],
  description: ['第一段说明'],
  notice: '须知一\n须知二',
  deliver: { mode: 'card', fields: ['兑换码'], content: [], tip: '' },
  ...over,
})

describe('登录', () => {
  it('账号密码不对返回 400；不带或带错令牌返回 401；只有登录接口不用令牌', () => {
    expectErr(() => env.api.handle('POST', '/admin/login', { username: 'admin', password: 'x' }), 400)
    expectErr(() => env.api.handle('GET', '/admin/me'), 401)
    expectErr(() => env.api.handle('GET', '/admin/goods/list', {}, { token: 'fake' }), 401)
    const { token, name } = env.api.handle('POST', '/admin/login', { username: ' admin ', password: 'admin123' })
    expect(token).toHaveLength(32)
    expect(name).toBe('店主')
    expect(env.api.handle('GET', '/admin/me', {}, { token }).username).toBe('admin')
  })

  it('登录保持 7 天；退出后令牌失效', () => {
    env.admin('GET', '/admin/me')
    env.clock += 7 * DAY - 1
    env.admin('GET', '/admin/me')
    env.clock += 1
    expectErr(() => env.admin('GET', '/admin/me'), 401)
    env.token = ''
    env.admin('POST', '/admin/logout')
    expectErr(() => env.api.handle('GET', '/admin/me', {}, { token: env.token }), 401)
  })

  it('重置演示数据后需要重新登录', () => {
    env.admin('POST', '/admin/dev/reset')
    expectErr(() => env.api.handle('GET', '/admin/me', {}, { token: env.token }), 401)
  })
})

describe('商品', () => {
  it('列表：筛选状态 / 分类 / 交付方式，带库存', () => {
    const all = env.admin('GET', '/admin/goods/list', { size: 100 })
    expect(all.total).toBe(120)
    expect(env.admin('GET', '/admin/goods/list', { status: 'soldout' }).list.map((g) => g.id).sort()).toEqual(['g017', 'g038'])
    expect(env.admin('GET', '/admin/goods/list', { mode: 'manual' }).list.map((g) => g.id).sort()).toEqual(['g112', 'g113', 'g114'])
    const c3 = env.admin('GET', '/admin/goods/list', { categoryId: 'c3', size: 100 })
    expect(c3.total).toBe(15)
    const fixed = env.admin('GET', '/admin/goods/list', { mode: 'fixed', size: 1 }).list[0]
    expect(fixed.stock).toBe(null)
    const byPrice = env.admin('GET', '/admin/goods/list', { orderBy: 'price', order: 'asc', size: 100 }).list.map((g) => g.price)
    expect(byPrice).toEqual([...byPrice].sort((a, b) => a - b))
  })

  it('新增：校验输入，保存后商城能看到、能下单', () => {
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ title: ' ' })), 400)
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ originPrice: 1990 })), 400) // 划线价要高于售价
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ price: 0 })), 400)
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ categoryId: 'c99' })), 400)
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ tags: ['a', 'b', 'c', 'd'] })), 400)
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ deliver: { mode: 'card', fields: [] } })), 400)
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ deliver: { mode: 'fixed', content: [] } })), 400)
    expectErr(() => env.admin('POST', '/admin/goods/save', goodsForm({ image: { url: 'javascript:alert(1)', w: 1, h: 1 } })), 400)

    const g = env.admin('POST', '/admin/goods/save', goodsForm())
    expect(g.id).toBe('g121')
    expect(g.notice).toEqual(['须知一', '须知二'])
    expect(g.image.url).toMatch(/^data:image\/svg\+xml/)
    expect(g.cardStats.unused).toBe(0)
    // 排序值最大，排在推荐流第一个；还没导入卡密，库存 0
    const first = env.shop('GET', '/goods/feed', { page: 1 }).list[0]
    expect(first).toMatchObject({ id: 'g121', stock: 0, price: 1990 })
    expectErr(() => env.create('g121'), 409)
    env.admin('POST', '/admin/cards/generate', { goodsId: 'g121', count: 20 })
    expect(env.pay(env.create('g121').id).status).toBe('completed')
  })

  it('编辑：改价后商城看到新价格，历史订单保持下单时的快照', () => {
    const o = env.pay(env.create('g005').id)
    const d = env.admin('GET', '/admin/goods/detail', { id: 'g005' })
    const saved = env.admin('POST', '/admin/goods/save', { ...d, price: 100, originPrice: 0, title: '改过的标题' })
    expect(saved.price).toBe(100)
    expect(env.shop('GET', '/goods/detail', { id: 'g005' })).toMatchObject({ price: 100, title: '改过的标题' })
    expect(env.shop('GET', '/orders/detail', { id: o.id }).goods.price).toBe(o.goods.price)
    expect(env.shop('GET', '/orders/detail', { id: o.id }).goods.title).toBe(o.goods.title)
  })

  it('有可售卡密时不能改卡密字段个数', () => {
    const d = env.admin('GET', '/admin/goods/detail', { id: 'g001' })
    const twoFields = { ...d, deliver: { mode: 'card', fields: ['账号', '密码'] } }
    expectErr(() => env.admin('POST', '/admin/goods/save', twoFields), 409)
    // 改字段名（个数不变）可以
    expect(env.admin('POST', '/admin/goods/save', { ...d, deliver: { mode: 'card', fields: ['激活码'] } }).deliver.fields).toEqual(['激活码'])
  })

  it('下架后商城看不到、不能下单，详情显示已下架；删除后详情 404', () => {
    expect(env.admin('POST', '/admin/goods/status', { ids: ['g001', 'g002'], status: 'off' }).count).toBe(2)
    const feed = env.shop('GET', '/goods/feed', { size: 50, categoryId: 'c1' }).list.map((g) => g.id)
    expect(feed).not.toContain('g001')
    expect(env.shop('GET', '/goods/detail', { id: 'g001' }).onSale).toBe(false)
    expect(expectErr(() => env.create('g001'), 409).message).toBe('商品已下架')
    env.admin('POST', '/admin/goods/status', { ids: ['g001'], status: 'on' })
    expect(env.create('g001').status).toBe('pending')

    const o = env.pay(env.create('g006').id)
    env.admin('POST', '/admin/goods/delete', { ids: ['g006'] })
    expectErr(() => env.shop('GET', '/goods/detail', { id: 'g006' }), 404)
    expectErr(() => env.admin('GET', '/admin/goods/detail', { id: 'g006' }), 404)
    expect(env.admin('GET', '/admin/goods/list', { size: 100 }).total).toBe(119)
    expect(env.shop('GET', '/orders/detail', { id: o.id }).goods.id).toBe('g006') // 历史订单不受影响
  })
})

describe('卡密', () => {
  it('导入前预览：有效、重复、格式错误分开数', () => {
    const existing = env.admin('GET', '/admin/cards/list', { goodsId: 'g001', size: 1 }).list[0].values[0]
    const text = ['AAAA-1111', '', 'BBBB-2222', 'AAAA-1111', existing].join('\n')
    const p = env.admin('POST', '/admin/cards/preview', { goodsId: 'g001', text })
    expect(p).toMatchObject({ validCount: 2, duplicateCount: 2, errorCount: 0 })
    expect(p.duplicates.map((x) => x.line)).toEqual([4, 5])
  })

  it('多字段卡密按 ---- / Tab / 逗号拆开，字段数不对算格式错误', () => {
    const text = 'u1@x.com----pw1\nu2@x.com\tpw2\nu3@x.com,pw3\nonlyone\nu4@x.com----pw4----extra'
    const p = env.admin('POST', '/admin/cards/preview', { goodsId: 'g120', text })
    expect(p.validCount).toBe(3)
    expect(p.sample[1]).toEqual(['u2@x.com', 'pw2'])
    expect(p.errors.map((e) => e.line)).toEqual([4, 5])
    expect(p.errors[0].reason).toMatch(/2 个字段/)
  })

  it('导入后库存增加；固定内容商品不能导入', () => {
    const before = env.shop('GET', '/goods/detail', { id: 'g017' }).stock
    const r = env.admin('POST', '/admin/cards/import', { goodsId: 'g017', text: 'NEW-1\nNEW-2\nNEW-3\nNEW-1' })
    expect(r).toMatchObject({ added: 3, duplicateCount: 1 })
    expect(env.shop('GET', '/goods/detail', { id: 'g017' }).stock).toBe(before + 3)
    expectErr(() => env.admin('POST', '/admin/cards/import', { goodsId: 'g017', text: 'NEW-1' }), 400) // 全是重复
    expectErr(() => env.admin('POST', '/admin/cards/import', { goodsId: 'g046', text: 'X' }), 409)
  })

  it('作废只对可售生效；已售和锁定中的不能删', () => {
    const o = env.create('g007')
    const list = env.admin('GET', '/admin/cards/list', { goodsId: 'g007', size: 100 }).list
    const locked = list.find((c) => c.orderId === o.id)
    const free = list.filter((c) => c.status === 'unused').slice(0, 2).map((c) => c.id)
    expect(env.admin('POST', '/admin/cards/void', { ids: [locked.id, ...free] }).count).toBe(2)
    expect(env.admin('POST', '/admin/cards/delete', { ids: [locked.id, free[0]] }).count).toBe(1)
    const stats = env.admin('GET', '/admin/cards/list', { goodsId: 'g007' }).stats
    expect(stats).toMatchObject({ locked: 1, void: 1 })
  })

  it('导出可售卡密：带 BOM 的 CSV，表头是字段名', () => {
    const csv = env.admin('GET', '/admin/cards/export', { goodsId: 'g120' })
    expect(csv.filename).toBe('卡密_g120.csv')
    expect(csv.text.startsWith(BOM)).toBe(true)
    const lines = csv.text.slice(1).split('\r\n')
    expect(lines[0]).toBe('账号,初始密码,状态,订单号,导入时间')
    expect(lines.length - 1).toBe(env.shop('GET', '/goods/detail', { id: 'g120' }).stock)
  })
})

describe('分类与 Banner', () => {
  it('分类下有商品不能删；新建的空分类能删；隐藏后商城不显示', () => {
    expectErr(() => env.admin('POST', '/admin/categories/delete', { id: 'c1' }), 409)
    expectErr(() => env.admin('POST', '/admin/categories/save', { name: '会员订阅' }), 400) // 重名
    const c = env.admin('POST', '/admin/categories/save', { name: '新分类' })
    expect(c.id).toBe('c9')
    env.admin('POST', '/admin/categories/delete', { id: 'c9' })
    env.admin('POST', '/admin/categories/save', { id: 'c2', name: '游戏点卡', visible: false })
    expect(env.shop('GET', '/categories').map((x) => x.id)).not.toContain('c2')
    expect(env.admin('GET', '/admin/categories').find((x) => x.id === 'c2')).toMatchObject({ visible: false, goodsCount: 15 })
  })

  it('分类上移下移，商城按新顺序显示', () => {
    env.admin('POST', '/admin/categories/move', { id: 'c2', dir: -1 })
    expect(env.shop('GET', '/categories').map((x) => x.id).slice(0, 3)).toEqual(['c2', 'c1', 'c3'])
    env.admin('POST', '/admin/categories/move', { id: 'c2', dir: -1 }) // 已经在最上面，不动
    expect(env.shop('GET', '/categories')[0].id).toBe('c2')
  })

  it('Banner 跳转的商品下架时有提醒；隐藏的 Banner 商城不显示', () => {
    const img = { ph: { hue: 30, title: '大促', sub: '', layout: 'banner' }, w: 750, h: 320 }
    expectErr(() => env.admin('POST', '/admin/banners/save', { title: '大促', image: img, link: { type: 'goods', id: 'nope' } }), 404)
    const b = env.admin('POST', '/admin/banners/save', { title: '大促', image: img, link: { type: 'goods', id: 'g010' } })
    expect(b.id).toBe('b5')
    expect(env.shop('GET', '/banners').map((x) => x.id)).toContain('b5')
    env.admin('POST', '/admin/goods/status', { ids: ['g010'], status: 'off' })
    expect(env.admin('GET', '/admin/banners').find((x) => x.id === 'b5')).toMatchObject({ linkWarn: '商品已下架' })
    env.admin('POST', '/admin/banners/save', { ...b, visible: false })
    expect(env.shop('GET', '/banners').map((x) => x.id)).not.toContain('b5')
    env.admin('POST', '/admin/banners/delete', { id: 'b5' })
    expect(env.admin('GET', '/admin/banners').map((x) => x.id)).not.toContain('b5')
  })
})

describe('订单', () => {
  it('演示数据：待办里有待发货和退款申请；页签数量加起来等于全部', () => {
    const counts = env.admin('GET', '/admin/orders/counts')
    expect(counts.delivering).toBe(2)
    expect(counts.refunding).toBe(3)
    expect(counts.pending).toBe(0)
    const { all, ...rest } = counts
    expect(Object.values(rest).reduce((a, b) => a + b, 0)).toBe(all)
    expect(all).toBeGreaterThan(300)
  })

  it('筛选：状态、订单号、买家、时间；详情带买家和 VIP', () => {
    const o = env.pay(env.create('g008').id)
    const byId = env.admin('GET', '/admin/orders/list', { keyword: o.id })
    expect(byId.list.map((x) => x.id)).toEqual([o.id])
    const mine = env.admin('GET', '/admin/orders/list', { buyer: '10001', size: 100 })
    expect(mine.total).toBe(1)
    const recent = env.admin('GET', '/admin/orders/list', { from: env.clock, size: 100 })
    expect(recent.list.map((x) => x.id)).toEqual([o.id])
    const refunding = env.admin('GET', '/admin/orders/list', { status: 'refunding', size: 100 })
    expect(refunding.list.every((x) => x.status === 'refunding')).toBe(true)
    const d = env.admin('GET', '/admin/orders/detail', { id: o.id })
    expect(d.buyer).toMatchObject({ id: '10001', nickname: '小店顾客' })
    expect(d.cardIds).toHaveLength(1)
    expect(d.events.map((e) => e.text)).toEqual(['提交订单', '支付成功', '已自动发货'])
  })

  it('后台备注只有后台看得到', () => {
    const o = env.create()
    expect(env.admin('POST', '/admin/orders/remark', { orderId: o.id, remark: ' 老客户 ' }).adminRemark).toBe('老客户')
    expect(env.shop('GET', '/orders/detail', { id: o.id })).not.toHaveProperty('adminRemark')
  })

  it('导出 CSV：按筛选导出；= 开头的文字加引号防公式', () => {
    env.shop('POST', '/orders/create', { goodsId: 'g001', remark: '=1+1' })
    const csv = env.admin('GET', '/admin/orders/export', { buyer: '10001' })
    const lines = csv.text.slice(1).split('\r\n')
    expect(lines[0].split(',')[0]).toBe('订单号')
    expect(lines).toHaveLength(2)
    expect(lines[1]).toContain(",'=1+1,")
  })
})

describe('用户', () => {
  it('概览：总数、付费率、普通用户和六档 VIP 人数与列表一致', () => {
    const ov = env.admin('GET', '/admin/users/overview')
    expect(ov.totalUsers).toBe(81)
    expect(ov.payingUsers).toBeLessThan(ov.totalUsers)
    expect(ov.payRate).toBeCloseTo(ov.payingUsers / ov.totalUsers)
    expect(ov.levels).toHaveLength(7)
    const users = env.admin('GET', '/admin/users/list', { size: 100 }).list
    ov.levels.forEach((level, i) => expect(level.users).toBe(users.filter((u) => u.vipLevel === i).length))
    expect(ov.levels.reduce((a, l) => a + l.users, 0)).toBe(81)
    expect(ov.levels.reduce((a, l) => a + l.share, 0)).toBeCloseTo(1)
  })

  it('列表：按 VIP / 活跃情况筛选，按累计消费排序；手机号打码', () => {
    env.admin('POST', '/admin/settings', { vipThresholds: [10000, 50000, 200000, 3000000, 5000000, 8000000] })
    const v3 = env.admin('GET', '/admin/users/list', { vip: 3, size: 100 })
    expect(v3.total).toBeGreaterThan(0)
    expect(v3.list.every((u) => u.vipLevel === 3 && u.spent >= 200000)).toBe(true)
    const never = env.admin('GET', '/admin/users/list', { active: 'never', size: 100 })
    expect(never.list.every((u) => u.spendCount === 0)).toBe(true)
    expect(never.list.map((u) => u.id)).toContain('10001')
    const sorted = env.admin('GET', '/admin/users/list', { orderBy: 'spent', size: 100 }).list.map((u) => u.spent)
    expect(sorted).toEqual([...sorted].sort((a, b) => b - a))
    const withPhone = env.admin('GET', '/admin/users/list', { size: 100 }).list.find((u) => u.phone)
    expect(withPhone.phone).toMatch(/^\d{3}\*{4}\d{4}$/)
  })

  it('详情：VIP 进度、消费概况、近 6 个月、常买分类', () => {
    const top = env.admin('GET', '/admin/users/list', { orderBy: 'spent', size: 1 }).list[0]
    const d = env.admin('GET', '/admin/users/detail', { id: top.id })
    expect(d.vip.level).toBe(top.vipLevel)
    expect(d.summary.spent).toBe(top.spent)
    expect(d.monthly).toHaveLength(6)
    expect(d.topCategories.length).toBeGreaterThan(0)
    expect(d.topCategories.length).toBeLessThanOrEqual(3)
    expectErr(() => env.admin('GET', '/admin/users/detail', { id: 'nope' }), 404)
  })

  it('用户详情不返回生日和亲友名单', () => {
    env.shop('GET', '/shop/info')
    const users = env.read('users')
    Object.assign(users[0], { birthday: '01-02', familyIds: ['s1'] })
    env.write('users', users)
    for (const call of [env.admin, env.as('kefu1')]) {
      const item = call('GET', '/admin/users/detail', { id: users[0].id })
      expect(item).not.toHaveProperty('birthday')
      expect(item).not.toHaveProperty('familyIds')
    }
  })

  it('改 VIP 门槛后重新定级', () => {
    const me = () => env.admin('GET', '/admin/users/detail', { id: '10001' }).vip
    const o = env.pay(env.create('g001').id)
    env.admin('POST', '/admin/settings', { vipThresholds: [1, 2, 3, 4, 5, o.amount] })
    expect(me().level).toBe(6)
    env.admin('POST', '/admin/settings', { vipThresholds: Array.from({ length: 6 }, (_, i) => o.amount + i + 1) })
    expect(me()).toMatchObject({ level: 0, need: 1 })
    expectErr(() => env.admin('POST', '/admin/settings', { vipThresholds: [3, 2, 1] }), 400)
    expectErr(() => env.admin('POST', '/admin/settings', { vipThresholds: [1, 2] }), 400)
  })

  it('备注和禁止下单', () => {
    expect(env.admin('POST', '/admin/users/remark', { id: '10002', remark: '常买字体' }).adminRemark).toBe('常买字体')
    env.admin('POST', '/admin/users/status', { id: '10002', status: 'disabled' })
    expect(env.admin('GET', '/admin/users/detail', { id: '10002' })).toMatchObject({ status: 'disabled', adminRemark: '常买字体' })
    expectErr(() => env.admin('POST', '/admin/users/status', { id: '10002', status: 'x' }), 400)
  })

  it('导出 CSV', () => {
    const csv = env.admin('GET', '/admin/users/export', { vip: 3 })
    const lines = csv.text.slice(1).split('\r\n')
    expect(lines[0].startsWith('用户ID,昵称,手机,邮箱,生日,VIP,累计消费')).toBe(true)
    expect(lines.length - 1).toBe(env.admin('GET', '/admin/users/list', { vip: 3 }).total)
  })
})

describe('设置与概览', () => {
  it('设置校验；返回存储用量', () => {
    expectErr(() => env.admin('POST', '/admin/settings', { shopName: '' }), 400)
    expectErr(() => env.admin('POST', '/admin/settings', { payTimeoutMin: 1 }), 400)
    expectErr(() => env.admin('POST', '/admin/settings', { refundDays: 0 }), 400)
    const s = env.admin('POST', '/admin/settings', { shopName: '星星小铺', lowStock: 3 })
    expect(s).toMatchObject({ shopName: '星星小铺', lowStock: 3, refundDays: 7 })
    expect(s.storageChars).toBeGreaterThan(100000)
  })

  it('概览：今日成交跟着订单变；待办数和订单页签一致', () => {
    const before = env.admin('GET', '/admin/dashboard', { days: 7 })
    expect(before.trend).toHaveLength(7)
    expect(env.admin('GET', '/admin/dashboard', { days: 30 }).trend).toHaveLength(30)
    expect(before.todo).toMatchObject({ delivering: 2, refunding: 3 })
    expect(before.todo.lowStock).toBe(4) // g017、g038 卖完，g023、g110 只剩两三件
    const o = env.pay(env.create('g009', 2).id)
    const after = env.admin('GET', '/admin/dashboard', { days: 7 })
    expect(after.today.gmv - before.today.gmv).toBe(o.amount)
    expect(after.today.paidOrders - before.today.paidOrders).toBe(1)
    expect(after.trend.at(-1).gmv).toBe(after.today.gmv)
    env.admin('POST', '/admin/settings', { lowStock: 0 })
    expect(env.admin('GET', '/admin/dashboard').todo.lowStock).toBe(2)
  })
})
