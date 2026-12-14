// 复用演示订单的时间和流转记录，商品、价位、打手和分成都从本店当前配置读取。
import { ORDER_STATUS as S } from '../constants/order.js'
import { demoFormValues } from '../utils/demoForm.js'
import { formatOrderOption } from '../utils/format.js'
import { quoteService } from './booking.js'
import { clearSecrets, goodsSnapshot, pickOrderType, readOrderForm, REPORT_BUYER_TEXT, serviceOptionSnapshot, staffLabel } from './orders.js'
import { summarizeByUser, vipLevelOf } from './stats.js'

function servicePool(goods) {
  return goods.filter((g) => !g.deleted && g.status === 'on' && g.deliver?.mode === 'service' &&
    (g.options?.length ? g.options.some((item) => item.price > 0) : g.price > 0))
}

// 优先选择使用次数少的商品，让每个可售专区在后台都有对应样例。
// 实际限购、分组、VIP 门槛、折扣和单位沿用下单报价，不取海报的空标价。
function selectOffer(pool, usage, order, plan, user, history, settings, assigned) {
  const score = (g) => {
    if (plan?.productId === g.id) return -1
    const mismatch = assigned && !assigned.games.includes(g.categoryId)
    return (mismatch ? 1000 : 0) + (usage.get(g.id) || 0)
  }
  const start = Number(order.id.slice(-4))
  const offset = start % pool.length
  const sorted = pool.slice(offset).concat(pool.slice(0, offset)).sort((a, b) => score(a) - score(b))
  for (const g of sorted) {
    const quote = quoteService(g, history, user, settings, order.createdAt)
    const options = quote.options.filter((item) => !item.blocked && item.price > 0 && !item.group?.includes('体验'))
    if (!options.length) continue
    const requested = plan?.productId === g.id && options.find((item) => item.id === plan.optionId)
    const item = requested || options[start % options.length]
    const quantity = Math.max(g.deliver.min || 1, Math.min(item.max, plan?.quantity || order.quantity))
    usage.set(g.id, (usage.get(g.id) || 0) + 1)
    return { g, item, quote, quantity }
  }
}

function fillTeam(order, boosters, option) {
  if (!order.boosterId) return
  const fit = boosters.filter((b) => b.games.includes(order.goods.categoryId))
  const lead = fit.find((b) => b.id === order.boosterId) || fit[0] || boosters[0]
  if (!lead) return
  const team = [lead]
  if (option.group === '双陪') {
    const partner = fit.find((b) => b.id !== lead.id)
    if (partner) team.push(partner)
  }
  order.boosterId = lead.id
  order.boosterIds = team.map((b) => b.id)
  order.acceptedBoosterIds = order.acceptedAt ? [...order.boosterIds] : []
  const dispatch = order.events.filter((e) => e.kind === 'dispatch').at(-1)
  if (dispatch) dispatch.text = '派单给打手 ' + team.map((b) => b.name).join('、')
  for (const e of order.events) {
    if (e.kind === 'accept' || e.kind === 'report') Object.assign(e, { by: staffLabel(lead), byId: lead.id })
  }
  if (team.length < 2) return
  // 双陪待接单示例中一人已接，已开始服务的两人都已接单。
  const first = order.events.findIndex((e) => e.kind === 'accept')
  const partner = team[1]
  const at = first < 0 ? order.dispatchedAt + 60000 : order.acceptedAt - 60000
  if (first < 0) order.acceptedBoosterIds = [partner.id]
  order.events.splice(first < 0 ? order.events.indexOf(dispatch) + 1 : first, 0, {
    at, byId: partner.id, by: staffLabel(partner), text: '已接单，等待搭档接单', kind: 'accept', hide: true,
  })
}

function fillReports(order, images, reviewer) {
  const { title, unit } = order.goods
  const detail = [title, formatOrderOption(order.goods)].filter(Boolean).join(' · ')
  let i = 0
  for (const e of order.events) {
    // 原始时间线用来识别旧版示例，只在生成当前示例时切换报单审核人。
    if (reviewer && (e.kind === 'confirm' || e.kind === 'reject')) {
      Object.assign(e, { by: staffLabel(reviewer), byId: reviewer.id, buyer: REPORT_BUYER_TEXT[e.kind] })
    }
    if (e.kind !== 'report') continue
    e.buyer = REPORT_BUYER_TEXT.report
    const report = order.reports[i++]
    report.text = `${i > 1 ? '已补充记录' : '已完成'} · ${detail} × ${order.quantity} ${unit}`
    const chars = Array.from(report.text)
    e.text = '报单：' + chars.slice(0, 20).join('') + (chars.length > 20 ? '…' : '')
    for (const [n, id] of report.imageIds.entries()) {
      const ph = images.get(id)?.image.ph
      if (ph) Object.assign(ph, { title: n ? '服务记录' : '结算截图', sub: title })
    }
  }
}

export function populateDemoOrders(timeline, goods, staff, settings) {
  const { users, orders, images, scenarios } = timeline
  const pool = servicePool(goods)
  const reviewer = staff.find((s) => s.role === 'admin' && s.status === 'active')
  const boosters = staff.filter((s) => s.role === 'booster' && s.status === 'active')
  if (!pool.length || !boosters.length) return { users, orders: [], images: [] }
  const imageMap = new Map(images.map((m) => [m.id, m]))
  const customers = new Map(users.map((u) => [u.id, u]))
  const usage = new Map()
  const histories = new Map()
  const result = []

  // 从早到晚报价，不能使用未来订单提前升等或提前占用每周权益。
  for (const order of [...orders].reverse()) {
    const user = customers.get(order.userId)
    const history = histories.get(user.id) || []
    const assigned = boosters.find((b) => b.id === order.boosterId)
    const plan = scenarios.get(order.id)
    const offer = selectOffer(pool, usage, order, plan, user, history, settings, assigned)
    if (!offer) continue
    const { g, item, quote, quantity } = offer
    // 新生成的待派单分别演示不指定、指定一人和指定两人。只用当前专区可用的打手。
    const preferred = (plan?.preferred || []).map((id) => boosters.find((b) => b.id === id))
      .filter((b) => b?.online && b.games.includes(g.categoryId))
      .map(({ id, name }) => ({ id, name, family: !!user.familyIds?.includes(id) }))
    if (preferred.length) Object.assign(order, { preferredBoosters: preferred, preferredBooster: preferred[0] })
    const snapshot = { ...goodsSnapshot(g), ...serviceOptionSnapshot(quote, item, preferred) }
    // 本地上传的封面仅按商品编号引用，避免在数百笔示例中重复存储大图。
    if (snapshot.image?.url?.startsWith('data:')) snapshot.image = null
    const type = pickOrderType(settings.orderTypes, g.deliver.orderType)
    const defaults = demoFormValues(g.deliver.form)
    const values = (g.deliver.form || []).map((f, i) => order.form.find((prev) => prev.label === f.label)?.value || defaults[i])
    const form = readOrderForm(g.deliver.form, values)
    Object.assign(order, {
      demo: true, goods: snapshot, form, quantity, amount: snapshot.price * quantity,
      orderType: type.id, orderTypeName: type.name, ratio: type.ratio,
    })
    if ([S.COMPLETED, S.CANCELLED, S.REFUNDED].includes(order.status) || order.deliveredAt) clearSecrets(order)
    fillTeam(order, boosters, item)
    fillReports(order, imageMap, reviewer)
    history.push(order)
    histories.set(user.id, history)
    result.push(order)
  }
  result.reverse()
  const active = new Set(result.map((o) => o.id))
  return { users, orders: result, images: images.filter((m) => active.has(m.orderId)) }
}

// 只在虚构买家上示范小家庭。商城当前账号保留给玩家自行选择。
export function seedDemoFamilies(users, orders, staff, settings, t) {
  const sums = summarizeByUser(orders)
  const pair = staff.filter((s) => s.role === 'booster' && s.status === 'active' && s.games.includes('df-top')).slice(0, 2)
  if (pair.length !== 2) return
  const queue = new Set(orders.filter((o) => o.demo && o.status === S.DISPATCHING).map((o) => o.userId))
  const candidates = users.filter((u) => u.status === 'active' && !u.familyIds && u.familyLockedAt == null &&
    vipLevelOf(sums.get(u.id)?.spent || 0, settings.vipThresholds) >= 1)
    .sort((a, b) => Number(queue.has(b.id)) - Number(queue.has(a.id)))
  for (const user of candidates.slice(0, 2)) {
    user.familyIds = pair.map((s) => s.id)
    user.familyLockedCount = pair.length
    user.familyLockedAt = t
  }
}
