// 数据版本：
//   没有 schema = 第一次打开、重置后，或者是加后台之前的旧版本（只存了 h5shop:orders 和 h5shop:profile）；
//   2 = 加了后台；3 = 多游戏陪玩服务；4 = 三角洲行动双板块；5 = 烽火地带增至五种玩法。
//   6 = 绝密海报商品；7 = 机密海报商品。只替换未修改的样例。
//   8 = 纵横巅峰赛、黑潮爆破、三三海报商品，补齐演示销量。
//   9 = 海报价位、限购及六档会员权益。
//   10 = 样例订单使用当前目录。只有与旧版生成结果完全一致的样例才更新。
//   11 = 陪玩服务由客服在线下处理收款，旧预约进入待派单并保留报名。
//   12 = 移除系统生成的示例订单、对应截图和示例顾客，保留实际业务与商品销量。
import { DEFAULT_VIP_THRESHOLDS } from '../constants/vip.js'
import { ORDER_STATUS as S } from '../constants/order.js'
import { buildInitialData, buildStaff, CURRENT_USER_ID, demoStartTime, demoTimeline, demoUsers } from './demo.js'
import { buildCatalog, buildDemoServices, DEFAULT_SETTINGS, SERVICES, SERVICE_KINDS, SERVICE_NOTICE } from './seed.js'
import { addEvent, blankOrder, clearSecrets } from './orders.js'
import { DAY, MINUTE, nextId } from './util.js'

export const SCHEMA = 12

const MODE_BY_OLD_TYPE = { code: 'card', text: 'card', link: 'fixed' }

/** 旧版订单（没有 schema 的版本）补上新字段 */
export function migrateOrder(o, goods) {
  const g = goods.find((x) => x.id === o.goods?.id)
  const order = blankOrder({
    ...o,
    userId: o.userId || CURRENT_USER_ID,
    goods: {
      ...o.goods,
      categoryId: o.goods?.categoryId || g?.categoryId || '',
      deliverMode: o.goods?.deliverMode || MODE_BY_OLD_TYPE[o.goods?.deliverType] || 'card',
    },
    events: [],
  })
  // 旧版退款是点了就退：申请时间 = 退款时间
  if (order.status === S.REFUNDED && !order.refundRequestedAt) order.refundRequestedAt = order.refundedAt
  addEvent(order, order.createdAt, '提交订单')
  if (order.paidAt) addEvent(order, order.paidAt, '支付成功')
  if (order.deliveredAt) addEvent(order, order.deliveredAt, '已自动发货')
  if (order.cancelledAt) addEvent(order, order.cancelledAt, order.cancelReason || '订单取消')
  if (order.refundedAt) addEvent(order, order.refundedAt, `退款：${order.refundReason || '用户申请退款'}`)
  return order
}

/** 还没付款、商品已经不在新目录里的订单：自动取消（付不了款了） */
function cancelOrphans(orders, goods, t) {
  const ids = new Set(goods.map((g) => g.id))
  for (const o of orders) {
    if (ids.has(o.goods?.id)) continue
    o.goods.retired = true
    if (o.status !== S.PENDING) continue
    Object.assign(o, { status: S.CANCELLED, cancelledAt: t, cancelReason: '商品已下架，订单自动取消' })
    clearSecrets(o)
    addEvent(o, t, o.cancelReason)
  }
}

/** 留下的旧订单 + 新的演示订单（编号撞了以旧的为准），按下单时间倒序 */
function mergeOrders(kept, fresh) {
  const ids = new Set(kept.map((o) => o.id))
  return kept.concat(fresh.filter((o) => !ids.has(o.id))).sort((a, b) => b.createdAt - a.createdAt)
}

const validOrderTypes = (v) => Array.isArray(v) && v.length > 0 && v.every((x) => x && x.id && x.name && Number.isFinite(x.ratio))

/** 没有 schema → 最新：旧版的个人信息并进用户 10001，旧订单补上新字段 */
function fromV1(db, data, t) {
  const oldProfile = db.load('profile', null)
  if (oldProfile) {
    const me = data.users.find((u) => u.id === CURRENT_USER_ID)
    for (const k of ['nickname', 'avatarColor', 'phone', 'email', 'bio']) if (k in oldProfile) me[k] = oldProfile[k]
  }
  const oldOrders = db.load('orders', []).map((o) => migrateOrder(o, data.goods))
  if (!oldOrders.length) return
  cancelOrphans(oldOrders, data.goods, t)
  data.orders = mergeOrders(oldOrders, data.orders)
}

/** 多游戏版默认给 10001 演示两笔订单，按当时的生成时间精确识别，避免误删买家后来购买的同款。 */
function isSeedExample(o, startedAt) {
  const age = startedAt - o.createdAt
  return (o.goods?.id === 'g213' && age === 70 * MINUTE) || (o.goods?.id === 'g201' && age === (2 * 1440 + 300) * MINUTE)
}

/** 保留店铺设置、买家资料和用户提交的订单；旧目录单独保留，不混入新的在售商品。 */
function upgradeCatalog(db, data, t, version) {
  const oldSettings = db.load('settings', {})
  const fresh = data.settings
  data.settings = { ...fresh, ...oldSettings }
  if (!validOrderTypes(data.settings.orderTypes)) data.settings.orderTypes = fresh.orderTypes

  const oldMe = db.load('users', []).find((u) => u.id === CURRENT_USER_ID)
  if (oldMe) data.users = data.users.map((u) => (u.id === CURRENT_USER_ID ? { ...u, ...oldMe } : u))

  const old = db.load('orders', [])
  let mine = old.filter((o) => o.userId === CURRENT_USER_ID)
  if (version === 3) {
    const previous = db.load('catalogV3', null) || {
      goods: db.load('goods', []),
      categories: db.load('categories', []),
      cards: db.load('cards', []),
      banners: db.load('banners', []),
    }
    db.save('catalogV3', previous)
    const startedAt = previous.goods.find((g) => g.id === 'g201')?.createdAt + 200 * DAY
    mine = mine.filter((o) => !isSeedExample(o, startedAt))
    const retained = new Set(mine.map((o) => o.id))
    const images = db.load('images', []).filter((image) => retained.has(image.orderId))
    const ids = new Set(images.map((image) => image.id))
    data.images = images.concat(data.images.filter((image) => !ids.has(image.id)))
    // 保留员工账号与停用状态，只将旧的擅长游戏映射为新版打手专长。
    const specialties = new Map(data.staff.map((st) => [st.id, st.games]))
    const staff = db.load('staff', [])
    if (staff.length) data.staff = staff.map((st) => ({ ...st, games: st.role === 'booster' ? specialties.get(st.id) || [] : [] }))
  }
  mine = mine.map((o) => blankOrder(o))
  cancelOrphans(mine, data.goods, t)
  data.orders = mergeOrders(mine, data.orders)
}

/** v4 缺少黑潮爆破、三三的分类、轮播及员工专长，对应商品由 addPosters 补齐。 */
function addOperationModes(db, t, catalog) {
  const added = new Set(['df-blast', 'df-trio'])
  const previous = db.load('categories', [])
  const categories = catalog.categories.map((c) => previous.find((p) => p.id === c.id) || c)
  const banners = db.load('banners', [])
  for (const banner of catalog.banners.filter((b) => added.has(b.link.id))) {
    if (banners.some((b) => b.link?.type === 'category' && b.link.id === banner.link.id)) continue
    if (banners.some((b) => b.id === banner.id)) banner.id = nextId(banners, 'b')
    banners.push(banner)
  }
  const defaults = buildStaff(t)
  const staff = db.load('staff', [])
  for (const member of staff) {
    if (member.role !== 'booster') continue
    const preset = defaults.find((s) => s.id === member.id)
    const extra = preset?.games.filter((id) => added.has(id)) || []
    member.games = [...new Set([...member.games, ...extra])]
  }
  return { banners, staff, categories }
}

/** 只导入尚未升级的玩法，保留已编辑的商品、历史订单快照和其他玩法的上下架状态。 */
function addPosters(db, data, t, version, catalog) {
  const incoming = new Set(['df-peak', 'df-blast', 'df-trio'])
  if (version < 7) incoming.add('df-secret')
  if (version < 6) incoming.add('df-top')
  const defaults = new Map([
    ...buildDemoServices(t).map((g) => [g.id, [g.categoryId, g.title, g.price]]),
    ['g1001', ['df-secret', '机密 · 跑刀陪玩', 3200]],
    ['g1002', ['df-secret', '机密 · 组队护航', 2800]],
    ['g1003', ['df-secret', '机密 · 新手教学', 5800]],
    ['g1004', ['df-top', '绝密 · 组队陪玩', 4800]],
    ['g1005', ['df-top', '绝密 · 组队护航', 3800]],
    ['g1006', ['df-top', '绝密 · 对局复盘', 6800]],
  ])
  const retired = new Set()
  const goods = db.load('goods', []).filter((g) => {
    if (!incoming.has(g.categoryId) || g.deleted || g.status !== 'on' || g.updatedAt !== g.createdAt || !defaults.has(g.id)) return true
    const [categoryId, title, price] = defaults.get(g.id)
    if (g.categoryId !== categoryId || g.title !== title || g.price !== price) return true
    retired.add(g.id)
    return false
  })
  const ids = new Set(goods.map((g) => g.id))
  // 仅为初始目录中尚无销量的商品补一次初值，之后由支付和退款更新。
  const sales = new Map(catalog.goods.map((g) => [g.id, g.sales]))
  for (const g of goods) {
    if (!g.sales && sales.has(g.id)) g.sales = sales.get(g.id)
  }
  data.goods = goods.concat(catalog.goods.filter((g) => g.poster && incoming.has(g.categoryId) && !ids.has(g.id)))
  const banners = data.banners || db.load('banners', [])
  const oldSubtitles = { 'df-secret': '跑刀陪玩 · 组队护航 · 新手教学', 'df-top': '组队陪玩 · 组队护航 · 对局复盘' }
  for (const categoryId of incoming) {
    const next = catalog.banners.find((b) => b.link.id === categoryId)
    const current = banners.find((b) => b.id === next.id && b.link?.type === 'category' && b.link.id === categoryId)
    const previous = oldSubtitles[categoryId] ?? SERVICES[categoryId].map(([, , name]) => name).join(' · ')
    if (current?.image?.ph?.sub === previous) {
      current.image.ph.sub = next.image.ph.sub
      data.banners = banners
    }
  }
  if (retired.size) {
    const orders = db.load('orders', [])
    const affected = orders.filter((o) => retired.has(o.goods?.id))
    if (affected.length) {
      cancelOrphans(affected, data.goods, t)
      data.orders = orders
    }
  }
}

function upgradeBooking(db, data, catalog) {
  const presets = new Map(catalog.goods.filter((g) => g.poster).map((g) => [g.id, g]))
  data.goods ??= db.load('goods', [])
  for (const g of data.goods) {
    const preset = presets.get(g.id)
    // 商家已定价或更换了海报时，不替它生成价位。
    if (!g.poster || !preset || g.price != null || g.options || g.categoryId !== preset.categoryId ||
      g.images?.[0]?.url !== preset.images[0].url) continue
    g.options = preset.options
    g.vipType = preset.vipType
    g.vipDiscount = true
    if (g.createdAt === g.updatedAt) {
      g.deliver.form = []
      g.deliver.unit = preset.deliver.unit
      g.limit = preset.limit
    }
  }
}

/** v9 没有示例标识。重放原始时间线，对照整单、报单截图，任何已编辑或来源不明的记录都保留。 */
function legacyDemoIds(orders, images, startedAt) {
  const timeline = demoTimeline(startedAt)
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
  const byId = (rows) => new Map(rows.map((row) => [row.id, row]))
  const original = byId(timeline.orders)
  const screenshots = byId(timeline.images)
  const edited = new Set(images.filter((m) => !same(m, screenshots.get(m.id))).map((m) => m.orderId))
  const storedImages = byId(images)
  for (const m of timeline.images) if (!storedImages.has(m.id)) edited.add(m.orderId)
  const matched = new Set()
  for (const o of orders) {
    const seed = original.get(o.id)
    if (!seed || !o.goods || edited.has(o.id)) continue
    // 旧商品退市标记由目录迁移另行补写，不是订单内容的一部分。
    const goods = { ...o.goods }
    delete goods.retired
    if (same({ ...o, goods }, seed)) matched.add(o.id)
  }
  return matched
}

// 只更新三个关联集合。商品上的展示销量独立保存，不随示例订单一起增减。
function removeExamples(db, data, version) {
  const users = data.users ?? db.load('users', [])
  const orders = data.orders ?? db.load('orders', [])
  const images = data.images ?? db.load('images', [])
  const startedAt = demoStartTime(users)
  const removed = version < 10 && startedAt != null
    ? legacyDemoIds(orders, images, startedAt) : new Set()
  for (const order of orders) if (order.demo === true) removed.add(order.id)

  if (removed.size) {
    data.orders = orders.filter((o) => !removed.has(o.id))
    const referenced = new Set(data.orders.flatMap((o) => (o.reports || []).flatMap((r) => r.imageIds || [])))
    data.images = images.filter((m) => !removed.has(m.orderId) || referenced.has(m.id))
  }
  // 根据建库时间还原种子身份，不能只凭相同编号或昵称删除顾客。
  if (startedAt == null) return
  const presets = new Map(demoUsers(startedAt).map((u) => [u.id, u]))
  const retained = new Set((data.orders ?? orders).map((o) => o.userId))
  data.users = users.filter((u) => {
    if (u.id === CURRENT_USER_ID) return true
    const seed = presets.get(u.id)
    if (!seed || u.joinedAt !== seed.joinedAt || u.nickname !== seed.nickname ||
      u.email !== seed.email || u.phone !== seed.phone) return true
    if (!retained.has(u.id)) return false
    // 旧版在初始化时为两名样例买家自动绑定小家庭，保留后续自行登记的名单。
    if (u.familyLockedAt === startedAt && u.familyLockedCount === 2 && u.familyIds?.length === 2) {
      delete u.familyIds
      delete u.familyLockedAt
      delete u.familyLockedCount
    }
    return true
  })
}

function upgradeThroughV11(ctx, version) {
  const { db } = ctx
  const t = ctx.now()
  let data
  if (version >= 4) {
    data = {}
    if (version < 9) {
      const catalog = buildCatalog(t)
      if (version === 4) data = addOperationModes(db, t, catalog)
      if (version < 8) addPosters(db, data, t, version, catalog)
      upgradeBooking(db, data, catalog)
    }
  } else {
    data = (ctx.buildData || buildInitialData)(t)
    if (version >= 2) upgradeCatalog(db, data, t, version)
    else fromV1(db, data, t)
  }

  const settings = data.settings || db.load('settings', {})
  const old = settings.vipThresholds
  if (version && old?.length === 3) {
    // 旧默认门槛直接换成权益表。保留店主已自定义的前三档，补齐递增的后续档。
    const levels = old.join() === '10000,50000,200000' ? [] : [...old]
    while (levels.length < 6) levels.push(Math.max(DEFAULT_VIP_THRESHOLDS[levels.length], (levels.at(-1) || 0) + 1))
    data.settings = { ...settings, vipThresholds: levels }
  }
  if (settings.notice === '本店使用演示数据，付款不会真实扣款。请勿填写真实账号或密码。') {
    data.settings = { ...(data.settings || settings), notice: DEFAULT_SETTINGS.notice }
  }
  data.goods ??= db.load('goods', [])
  for (const g of data.goods) {
    if (g.deliver?.mode !== 'service') continue
    g.offlineService = true
    // 仅补齐未编辑过的预置海报。保留店主设置的表单，包括主动关闭收集的商品。
    if (g.poster && g.createdAt === g.updatedAt && !g.deliver.form?.length) {
      g.deliver.form = SERVICE_KINDS.fun.form.map((field) => ({ ...field, required: false }))
    }
    if (g.notice?.[0] === '请确认玩法和区服，付款后由客服安排打手。你可以在订单详情查看服务进度。') {
      g.notice[0] = SERVICE_NOTICE[0]
    }
  }
  data.orders ??= db.load('orders', [])
  for (const o of data.orders) {
    delete o.wecom
    if (o.status !== S.PENDING || o.goods?.deliverMode !== 'service' || o.paidAt != null) continue
    o.status = S.DISPATCHING
    o.stateAt = o.releasedAt ?? o.createdAt
    o.offlineService = true
    o.expireAt = null
    delete o.paymentDeferred
  }
  return data
}

/** 每次请求开头调用；数据已是最新版本时什么都不做 */
export function ensureData(ctx) {
  const { db } = ctx
  const version = db.load('schema', 0)
  if (version >= SCHEMA) return
  const data = version < 11 ? upgradeThroughV11(ctx, version) : {}
  if (version >= 4) removeExamples(db, data, version)
  for (const [key, value] of Object.entries(data)) db.save(key, value)
  if (version < 11) db.remove('profile')
  if (version < 3) db.remove('adminSessions') // 早期版本的登录没有员工编号
  db.save('schema', SCHEMA)
}
