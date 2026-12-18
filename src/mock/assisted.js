// 客服代客下单：顾客在 KOOK 上找客服，客服在后台替顾客录单。
// 每张订单都要记在一个买家账号下（VIP、限购、消费统计都按买家算），所以顾客名册里的人第一次下单时，
// 自动建一个不能登录的“代管买家账号”并和名册关联；名册里的等级就成了这个账号的 VIP 保底。
// 名册已关联真实买家的，订单直接记在该买家名下。
import { ERR } from '../api/errors.js'
import { AVATAR_COLORS } from '../constants/user.js'
import { VIP_NAMES } from '../constants/vip.js'
import { availableBoosters, bookingStaff, quoteService } from './booking.js'
import { nextCustomerId, syncVipFloors } from './customers.js'
import { realFormField } from './seed.js'
import { fail, textLen, toInt, trimStr } from './util.js'

const STAFF = ['admin', 'cs']

export const ASSISTED_ROUTE_ROLES = {
  'GET /admin/assisted/customers': STAFF,
  'GET /admin/assisted/goods': STAFF,
  'GET /admin/assisted/quote': STAFF,
  'POST /admin/orders/create': STAFF,
}

function readKookName(value) {
  const name = trimStr(value)
  if (!name) fail(ERR.BAD_REQUEST, '请选择顾客，或填写新顾客的 KOOK 昵称')
  if (textLen(name) > 32) fail(ERR.BAD_REQUEST, 'KOOK 昵称最多 32 个字')
  return name
}

// 只给客服看下单需要的字段，不带名册备注。
const customerView = (c) => ({
  id: c.id, kookName: c.kookName, kookTag: c.kookTag, kookId: c.kookId || '',
  vipFloor: c.vipFloor, vipName: c.vipFloor ? VIP_NAMES[c.vipFloor] : '普通', linked: !!c.userId,
})

export function assistedRoutes(ctx, svc) {
  const { now } = ctx

  function sellable(g, categories) {
    return !g.deleted && g.status === 'on' && g.deliver?.mode === 'service' && categories.some((c) => c.id === g.categoryId && c.visible)
  }

  function findGoods(id) {
    const categories = ctx.load('categories')
    const g = ctx.load('goods').find((x) => x.id === id)
    if (!g || !sellable(g, categories)) fail(ERR.NOT_FOUND, '商品不存在或已下架')
    return { g, category: categories.find((c) => c.id === g.categoryId) }
  }

  function findCustomer(list, id) {
    const c = list.find((x) => x.id === toInt(id))
    if (!c) fail(ERR.NOT_FOUND, '名册里没有这位顾客')
    return c
  }

  /** 报价用的买家：已关联的用真实账号，还没关联的按名册等级临时算。 */
  function shopperOf(customer) {
    const u = customer?.userId ? ctx.load('users').find((x) => x.id === customer.userId) : null
    return u || { id: '', vipFloor: customer?.vipFloor || 0, familyIds: [] }
  }

  /** 名册顾客对应的买家账号；没有就新建代管账号并关联。 */
  function buyerOf(customer, list) {
    const users = ctx.load('users')
    if (customer.userId) {
      const u = users.find((x) => x.id === customer.userId)
      if (!u) fail(ERR.STATE, '名册关联的买家账号不存在，请让管理员在 KOOK 顾客名册里重新关联')
      return u
    }
    const t = now()
    const id = String(Math.max(20000, ...users.map((u) => Number(u.id) || 0)) + 1)
    const taken = new Set(users.map((u) => String(u.username || '').toLowerCase()))
    let username = 'kook-' + customer.id
    for (let i = 2; taken.has(username); i++) username = `kook-${customer.id}-${i}`
    const user = {
      id, username, nickname: customer.kookName, avatarColor: AVATAR_COLORS[customer.id % AVATAR_COLORS.length],
      phone: '', email: '', bio: '', status: 'active', adminRemark: '', joinedAt: t,
      vipFloor: customer.vipFloor, managed: true, rosterId: customer.id,
    }
    users.push(user)
    ctx.save('users', users)
    Object.assign(customer, { userId: id, updatedAt: t })
    ctx.save('customers', list)
    syncVipFloors(ctx, list)
    return ctx.load('users').find((u) => u.id === id)
  }

  return {
    'GET /admin/assisted/customers': ({ keyword }) => {
      const kw = trimStr(keyword).toLowerCase()
      const list = ctx.load('customers')
        .filter((c) => !kw || [c.kookName, c.kookTag, c.kookId].some((v) => String(v || '').toLowerCase().includes(kw)))
        .sort((a, b) => b.vipFloor - a.vipFloor || a.kookName.localeCompare(b.kookName, 'zh-CN'))
      return { list: list.slice(0, 30).map(customerView), total: list.length }
    },

    'GET /admin/assisted/goods': () => {
      const categories = ctx.load('categories')
      const goods = ctx.load('goods').filter((g) => sellable(g, categories))
      return categories
        .filter((c) => c.visible)
        .map((c) => ({ id: c.id, name: c.name, goods: goods.filter((g) => g.categoryId === c.id).map((g) => ({ id: g.id, title: g.title })) }))
        .filter((c) => c.goods.length)
    },

    'GET /admin/assisted/quote': ({ goodsId, customerId }) => {
      const { g, category } = findGoods(goodsId)
      const customer = customerId == null || customerId === '' ? null : findCustomer(ctx.load('customers'), customerId)
      const user = shopperOf(customer)
      const orders = ctx.load('orders')
      const quote = quoteService(g, user.id ? orders : [], user, ctx.settings(), now())
      const boosters = availableBoosters(bookingStaff(ctx), orders, g.categoryId, user, quote.vip.level)
      return {
        goods: {
          id: g.id, title: g.title, categoryName: category?.name || '', unit: g.deliver.unit || '', min: g.deliver.min || 1, limit: g.limit,
          form: (g.deliver.form || []).filter((f) => !ctx.real || realFormField(f)).map(({ label, required }) => ({ label, required: !!required })),
        },
        vip: { level: quote.vip.level, name: VIP_NAMES[quote.vip.level] },
        options: quote.options,
        boosters: boosters.map((b) => ({ id: b.id, name: b.name, family: !!b.family })),
      }
    },

    // 名册里没有的顾客，填 KOOK 昵称后一起加进名册（等级为普通，管理员可在名册里调整）。
    'POST /admin/orders/create': (d, { me }) => {
      const list = ctx.load('customers')
      let customer
      if (d.customerId != null && d.customerId !== '') customer = findCustomer(list, d.customerId)
      else {
        const kookName = readKookName(d.kookName)
        customer = list.find((c) => c.kookName === kookName)
        if (!customer) {
          const t = now()
          customer = { id: nextCustomerId(list), kookName, kookTag: '', vipFloor: 0, userId: '', kookId: '', note: '', source: '代客下单', createdAt: t, updatedAt: t }
          list.push(customer)
          ctx.save('customers', list)
        }
      }
      findGoods(d.goodsId)
      const buyer = buyerOf(customer, list)
      const order = svc.createOrder(buyer.id, {
        goodsId: d.goodsId, quantity: d.quantity, optionId: d.optionId, preferredBoosterIds: d.preferredBoosterIds ?? [],
        expectedAmount: d.expectedAmount, form: d.form,
        contactType: d.contactType || 'kook', contact: d.contact ?? customer.kookName, gameId: d.gameId, teamCode: d.teamCode,
      }, { assisted: me, adminRemark: d.adminRemark })
      return { id: order.id, amount: order.amount, customer: customerView(customer) }
    },
  }
}
