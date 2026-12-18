// 客服按明确选择的顾客开单。昵称不能用于确定已有订单、消费或 VIP 的归属。
import { ERR } from '../api/errors.js'
import { VIP_NAMES } from '../constants/vip.js'
import { matchKookProfile } from '../utils/kookProfile.js'
import { availableBoosters, bookingStaff, quoteService } from './booking.js'
import { nextCustomerId, saveCustomers } from './identity.js'
import { summarizeByUser, vipLevelOf } from './stats.js'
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
const customerView = (c, level = c.vipFloor) => ({
  id: c.id, userId: c.userId, kookName: c.kookName, kookTag: c.kookTag, kookId: c.kookId || '',
  ...(c.shopName && c.shopName !== c.kookName && { shopName: c.shopName }),
  ...(c.avatar && { avatar: c.avatar }),
  ...(c.kookProfile?.avatar && { kookAvatar: c.kookProfile.avatar }),
  vipFloor: c.vipFloor, vipName: level ? VIP_NAMES[level] : '普通', linked: !!c.userId,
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

  // 纯商城顾客也可以代下单，无需为了选人另建一份 KOOK 资料。
  function allCustomers() {
    const roster = new Map(ctx.load('customers').map(c => [c.userId, c]))
    const profiles = ctx.kookProfiles?.()
    return ctx.load('users').map(u => {
      const c = roster.get(u.id)
      const kookProfile = profiles?.get(c?.kookId)
      return {
        id: c?.id ?? null, userId: u.id, avatar: u.avatar, shopName: u.nickname,
        kookName: kookProfile?.nickname || c?.kookName || u.nickname, localName: c?.kookName,
        kookTag: c?.kookTag || '', kookId: c?.kookId || '', vipFloor: u.vipFloor || 0, kookProfile,
      }
    })
  }

  function findCustomer({ customerId, userId, kookId }) {
    const byRoster = customerId != null && customerId !== ''
    const c = allCustomers().find(x => byRoster ? x.id === toInt(customerId) : x.userId === userId)
    if (!c) fail(ERR.NOT_FOUND, '没有找到这位顾客')
    if ((userId !== undefined && userId !== c.userId) || (kookId !== undefined && kookId !== (c.kookId || ''))) {
      fail(ERR.STATE, '顾客身份已变化，请重新选择')
    }
    return c
  }

  function shopperOf(customer) {
    if (!customer) return { id: '', vipFloor: 0, familyIds: [] }
    const buyer = ctx.load('users').find(u => u.id === customer.userId)
    if (!buyer) fail(ERR.STATE, '顾客档案未就绪，请联系管理员')
    return buyer
  }

  return {
    'GET /admin/assisted/customers': ({ keyword }) => {
      const kw = trimStr(keyword).toLowerCase()
      const sums = summarizeByUser(ctx.load('orders'))
      const { vipThresholds } = ctx.settings()
      const list = allCustomers()
        .filter(c => !kw || [c.userId, c.kookName, c.localName, c.shopName, c.kookTag, c.kookId]
          .some(v => String(v || '').toLowerCase().includes(kw)) || matchKookProfile(c.kookProfile, kw))
        .map(c => ({ ...c, level: vipLevelOf(sums.get(c.userId)?.spent || 0, vipThresholds, c.vipFloor) }))
        .sort((a, b) => b.level - a.level || a.kookName.localeCompare(b.kookName, 'zh-CN'))
      return { list: list.slice(0, 30).map(c => customerView(c, c.level)), total: list.length }
    },

    'GET /admin/assisted/goods': () => {
      const categories = ctx.load('categories')
      const goods = ctx.load('goods').filter((g) => sellable(g, categories))
      return categories
        .filter((c) => c.visible)
        .map((c) => ({ id: c.id, name: c.name, goods: goods.filter((g) => g.categoryId === c.id).map((g) => ({ id: g.id, title: g.title })) }))
        .filter((c) => c.goods.length)
    },

    'GET /admin/assisted/quote': ({ goodsId, customerId, userId }) => {
      const { g, category } = findGoods(goodsId)
      const customer = customerId || userId ? findCustomer({ customerId, userId }) : null
      const user = shopperOf(customer)
      const orders = ctx.load('orders')
      const quote = quoteService(g, user.id ? orders : [], user, ctx.settings(), now())
      const boosters = availableBoosters(bookingStaff(ctx), orders, g.categoryId, user, quote.vip.level, ctx.kookProfiles?.())
      return {
        goods: {
          id: g.id, title: g.title, categoryName: category?.name || '', unit: g.deliver.unit || '', min: g.deliver.min || 1, limit: g.limit,
          form: (g.deliver.form || []).filter((f) => !ctx.real || realFormField(f)).map(({ label, required }) => ({ label, required: !!required })),
        },
        vip: { level: quote.vip.level, name: VIP_NAMES[quote.vip.level] },
        options: quote.options,
        boosters: boosters.map((b) => ({ id: b.id, name: b.name, family: !!b.family,
          ...(b.avatar && { avatar: b.avatar }), ...(b.kookAvatar && { kookAvatar: b.kookAvatar }) })),
      }
    },

    // 名册里没有的顾客，填 KOOK 昵称后一起加进名册（等级为普通，管理员可在名册里调整）。
    'POST /admin/orders/create': (d, { me }) => {
      let customer
      if ((d.customerId != null && d.customerId !== '') || d.userId) {
        customer = findCustomer(d)
      } else {
        const list = ctx.load('customers')
        const kookName = readKookName(d.kookName)
        if (allCustomers().some(c => [c.kookName, c.localName, c.shopName, c.userId, c.kookId, ...(c.kookProfile?.aliases || [])].includes(kookName))) {
          fail(ERR.STATE, '已有同名顾客，请核对顾客编号或 KOOK ID 后选择。确为新人请管理员建档')
        }
        const t = now()
        customer = { id: nextCustomerId(list, ctx), kookName, kookTag: '', vipFloor: 0, userId: '', kookId: '', note: '', source: '代客下单', createdAt: t, updatedAt: t }
        list.push(customer)
        saveCustomers(ctx, list)
      }
      findGoods(d.goodsId)
      const buyer = shopperOf(customer)
      const order = svc.createOrder(buyer.id, {
        goodsId: d.goodsId, quantity: d.quantity, optionId: d.optionId, preferredBoosterIds: d.preferredBoosterIds ?? [],
        expectedAmount: d.expectedAmount, form: d.form,
        contactType: d.contactType || 'kook', contact: d.contact ?? customer.kookName, gameId: d.gameId, teamCode: d.teamCode,
      }, { assisted: me, adminRemark: d.adminRemark })
      return { id: order.id, amount: order.amount, customer: customerView(customer) }
    },
  }
}
