// 商城（H5）接口。字段形状就是一份能跑的接口说明，换真后端时照着实现即可。
import { ERR } from '../api/errors.js'
import { deliverTag, ORDER_STATUS, tabMatches } from '../constants/order.js'
import { AVATAR_COLORS } from '../constants/user.js'
import { CURRENT_USER_ID } from './demo.js'
import { publicImage } from './placeholder.js'
import { cardStatsByGoods } from './stats.js'
import { availableBoosters, bookingStaff, boosterRoster, buyerVip, quoteService } from './booking.js'
import { readAvatar } from './boosterProfiles.js'
import { realFormField } from './seed.js'
import { buyerFamily, lockFamily } from './vipFamily.js'
import { fail, paginate, textLen, trimStr } from './util.js'
import { buyerOrderView, viewContext } from './views.js'

/** 商品按排序值从大到小，一样大按编号 */
export const bySort = (a, b) => b.sort - a.sort || a.id.localeCompare(b.id)

/** 交付内容的字段名：卡密 / 人工发货看 fields，固定内容看 content 的名称；陪玩服务没有交付内容 */
export const deliverLabels = (g) => (g.deliver.mode === 'fixed' ? g.deliver.content.map((f) => f.label) : g.deliver.fields || [])

const STATUS_ORDER = { available: 0, busy: 1, offline: 2 }

const pricedService = (g) => g.deliver.mode === 'service' && (g.options?.length ? g.options.some((o) => o.price > 0) : g.price > 0)

export function shopRoutes(ctx, svc) {
  function uidOf(meta) {
    if (meta?.userId) return meta.userId
    if (ctx.real) fail(ERR.UNAUTHORIZED, '请先登录')
    return CURRENT_USER_ID
  }

  // 游客只取普通报价，不关联任何存量买家的订单、折扣和小家庭。
  const shopper = (meta) => ctx.real && !meta?.userId ? { id: null } : findMe(meta)
  const sellableMode = (g) => !ctx.real || g.deliver?.mode === 'service'

  const stockOf = (g, stats) => (g.deliver.mode === 'card' ? stats.get(g.id)?.unused || 0 : null)

  function cardCover(g) {
    const image = publicImage(g.image)
    // 后台只上传了一张长图时也限制列表里的预览高度，详情仍使用原图。
    return g.poster ? { ...image, h: Math.min(image.h, Math.round(image.w * 1.2)) } : image
  }

  // 商品卡片（瀑布流）
  const toCard = (g, stats) => ({
    id: g.id,
    poster: !!g.poster,
    categoryId: g.categoryId,
    title: g.title,
    subtitle: g.subtitle,
    price: g.price,
    minPrice: g.options?.length ? Math.min(...g.options.map((o) => o.price)) : g.price,
    multiPrice: !!g.options?.length,
    originPrice: g.originPrice,
    sales: g.sales,
    tags: [deliverTag(g.deliver.mode), ...g.tags],
    image: cardCover(g),
    deliverMode: g.deliver.mode,
    unit: g.deliver.mode === 'service' ? g.deliver.unit : '', // 陪玩服务的计价单位：¥30 / 小时
    stock: stockOf(g, stats), // null = 不限
  })

  // 给买家看的订单（白名单，见 views.js）：看不到打手、卡密编号、后台备注；带上「现在能不能申请退款」
  const toUserOrder = (o, detail = false) => buyerOrderView(o, viewContext(ctx), detail)

  function myOrders(meta) {
    const id = uidOf(meta)
    return ctx.load('orders').filter((o) => o.userId === id)
  }

  function findMe(meta, users = ctx.load('users')) {
    const id = uidOf(meta)
    const me = users.find((u) => u.id === id)
    if (!me) fail(ERR.NOT_FOUND, '用户不存在')
    return me
  }

  function listedGoods({ categoryId, sectionId } = {}) {
    const visible = new Set(ctx.load('categories')
      .filter((c) => c.visible && (!sectionId || c.sectionId === sectionId) && (!categoryId || c.id === categoryId))
      .map((c) => c.id))
    return ctx.load('goods').filter((g) => sellableMode(g) && !g.deleted && g.status === 'on' && visible.has(g.categoryId))
  }

  function rosterFor(services, meta) {
    const categoryIds = new Set(services.map((g) => g.categoryId))
    const user = shopper(meta)
    const orders = ctx.load('orders')
    const level = user.id ? buyerVip(orders, user.id, ctx.settings(), ctx.now(), user.vipFloor).level : 0
    // 仅建档的打手可以展示，不能因资料里的接单开关成为预约候选人。
    const roster = ctx.load('staff').map(s => ctx.real && !s.passwordHash ? { ...s, online: false } : s)
    return boosterRoster(roster, orders, categoryIds, user, level, ctx.kookProfiles?.())
  }

  function profileOf(me) {
    const vip = buyerVip(ctx.load('orders'), me.id, ctx.settings(), ctx.now(), me.vipFloor)
    const { id, nickname, avatarColor, phone, email, bio, joinedAt } = me
    return { id, nickname, avatarColor, phone, email, bio, joinedAt, vip,
      ...(ctx.real && { username: me.username, avatar: me.avatar || '', kookAvatar: ctx.kookAvatarForBuyer?.(id) || '' }) }
  }

  function validateProfile(p) {
    const nickname = trimStr(p.nickname)
    if (!nickname) fail(ERR.BAD_REQUEST, '昵称不能为空')
    if (textLen(nickname) > 12) fail(ERR.BAD_REQUEST, '昵称最多 12 个字')
    if (p.phone && !/^1\d{10}$/.test(p.phone)) fail(ERR.BAD_REQUEST, '手机号格式不正确')
    if (p.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(p.email)) fail(ERR.BAD_REQUEST, '邮箱格式不正确')
    if (p.bio && textLen(p.bio) > 50) fail(ERR.BAD_REQUEST, '个性签名最多 50 个字')
    if (p.avatarColor && !AVATAR_COLORS.includes(p.avatarColor)) fail(ERR.BAD_REQUEST, '头像颜色不可用')
    return { ...p, nickname }
  }

  return {
    'GET /shop/info': () => {
      const s = ctx.settings()
      return { shopName: s.shopName, contact: s.contact, notice: s.notice, refundEnabled: s.refundEnabled, refundDays: s.refundDays }
    },

    'GET /banners': () => {
      const visible = new Set(ctx.load('categories').filter((c) => c.visible).map((c) => c.id))
      const goods = ctx.load('goods')
      return ctx
        .load('banners')
        .filter((b) => {
          if (!b.visible) return false
          if (b.link?.type === 'category') return visible.has(b.link.id)
          if (b.link?.type === 'goods') return goods.some((g) => g.id === b.link.id && sellableMode(g) && !g.deleted && g.status === 'on' && visible.has(g.categoryId))
          return true
        })
        .map((b) => ({ id: b.id, title: b.title, image: publicImage(b.image).url, link: b.link }))
    },

    'GET /categories': () =>
      ctx
        .load('categories')
        .filter((c) => c.visible)
        .map(({ id, name, sectionId, sectionName, label }) => ({ id, name, sectionId, sectionName, label })),

    'GET /boosters': (_, meta) => rosterFor(listedGoods().filter(pricedService), meta)
      .map((b) => ({ ...b, platform: 'PC' }))
      .sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]),

    'GET /goods/feed': ({ categoryId, sectionId, boosterId, page = 1, size = 10 }, meta) => {
      let source = listedGoods({ categoryId, sectionId })
      if (boosterId) {
        const services = source.filter(pricedService)
        const booster = rosterFor(services, meta).find((b) => b.id === boosterId && b.status === 'available')
        source = booster ? services.filter((g) => booster.categoryIds.includes(g.categoryId)) : []
      }
      const stats = cardStatsByGoods(ctx.load('cards'))
      const res = paginate(source.sort(bySort), page, size)
      return { ...res, list: res.list.map((g) => toCard(g, stats)) }
    },

    'GET /goods/detail': ({ id }, meta) => {
      const g = ctx.load('goods').find((x) => x.id === id && sellableMode(x) && !x.deleted)
      if (!g) fail(ERR.NOT_FOUND, '商品不存在或已下架')
      const cat = ctx.load('categories').find((c) => c.id === g.categoryId)
      const stats = cardStatsByGoods(ctx.load('cards'))
      const orders = ctx.load('orders')
      let booking = {}
      if (g.deliver.mode === 'service') {
        const user = shopper(meta)
        booking = quoteService(g, user.id ? orders : [], user, ctx.settings(), ctx.now())
        booking.boosters = availableBoosters(bookingStaff(ctx), orders, g.categoryId, user, booking.vip.level, ctx.kookProfiles?.())
        if (!user.id) delete booking.vip
      } else if (g.minVip || g.userLimit) {
        const rule = quoteService(g, orders, findMe(meta), ctx.settings(), ctx.now()).options[0]
        if (rule) booking = { purchaseBlock: rule.blocked, remainingLimit: rule.max }
      }
      return {
        ...toCard(g, stats),
        ...booking,
        categoryName: cat?.name || '',
        onSale: g.status === 'on' && !!cat?.visible,
        limit: g.limit,
        min: g.deliver.mode === 'service' ? g.deliver.min || 1 : 1,
        deliverTip: g.deliver.mode === 'manual' || g.deliver.mode === 'service' ? g.deliver.tip : '',
        deliverFields: deliverLabels(g),
        form: (g.deliver.form || []).filter((f) => !ctx.real || realFormField(f))
          .map(({ label, required, visible }) => ({ label, required, visible })),
        images: (g.poster && g.images.length ? g.images : [g.image, ...g.images]).map((img) => publicImage(img).url),
        description: g.description,
        notice: g.notice,
      }
    },

    'POST /orders/create': (d, meta) => toUserOrder(svc.createOrder(uidOf(meta), d), true),

    ...(ctx.real && {
      'POST /orders/team-code': (d, meta) => toUserOrder(svc.updateTeamCode(uidOf(meta), d), true),
    }),

    // 模拟「支付渠道扣款成功 + 支付回调」
    'POST /orders/pay': ({ orderId }, meta) => toUserOrder(svc.pay(uidOf(meta), orderId), true),

    'POST /orders/cancel': ({ orderId }, meta) => toUserOrder(svc.cancel(uidOf(meta), orderId), true),

    'POST /orders/refund': ({ orderId, reason = '' }, meta) => toUserOrder(svc.requestRefund(uidOf(meta), orderId, reason), true),

    'POST /orders/refund-cancel': ({ orderId }, meta) => toUserOrder(svc.cancelRefund(uidOf(meta), orderId), true),

    // status：all | ongoing（待发货 + 服务中）| aftersale（退款中 + 已退款）| 或者某个具体状态
    'GET /orders/list': ({ status = 'all', page = 1, size = 10 }, meta) => {
      const source = myOrders(meta)
        .filter((o) => tabMatches(status, o.status))
        .sort((a, b) => b.createdAt - a.createdAt)
      const res = paginate(source, page, size)
      return { ...res, list: res.list.map((o) => toUserOrder(o)) }
    },

    'GET /orders/detail': ({ id }, meta) => {
      const o = myOrders(meta).find((x) => x.id === id)
      if (!o) fail(ERR.NOT_FOUND, '订单不存在')
      return toUserOrder(o, true)
    },

    // 每个状态各几单，外加 all、ongoing（进行中）、aftersale（退款售后）
    'GET /orders/counts': (d, meta) => {
      const counts = { all: 0, ...Object.fromEntries(Object.values(ORDER_STATUS).map((k) => [k, 0])), ongoing: 0, aftersale: 0 }
      for (const o of myOrders(meta)) {
        counts.all += 1
        if (o.status in counts) counts[o.status] += 1
        if (tabMatches('ongoing', o.status)) counts.ongoing += 1
        if (tabMatches('aftersale', o.status)) counts.aftersale += 1
      }
      return counts
    },

    'GET /user/profile': (d, meta) => profileOf(findMe(meta)),

    'GET /user/vip-family': (d, meta) => buyerFamily(ctx, findMe(meta)),

    'POST /user/vip-family': (d, meta) => {
      const users = ctx.load('users')
      return lockFamily(ctx, users, findMe(meta, users), d)
    },

    'POST /user/profile': (patch, meta) => {
      const users = ctx.load('users')
      const me = findMe(meta, users)
      const merged = { ...me }
      for (const k of ['nickname', 'avatarColor', 'phone', 'email', 'bio']) if (k in patch) merged[k] = patch[k]
      if (ctx.real && 'avatar' in patch) merged.avatar = readAvatar(patch.avatar)
      Object.assign(me, validateProfile(merged)) // id、注册时间、状态都不在可改字段里
      ctx.save('users', users)
      return profileOf(me)
    },

    // 开发辅助：恢复全部初始演示数据（商城和后台一起）
    'POST /dev/reset': () => {
      if (ctx.real) fail(ERR.FORBIDDEN, '正式店铺不能重置演示数据')
      ctx.db.resetAll()
      return true
    },
  }
}
