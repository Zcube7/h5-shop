// 店铺初始化保留商品、员工和当前顾客。旧版示例买家和订单仅用于迁移识别及测试。
import { ORDER_STATUS as S } from '../constants/order.js'
import { DEMO_ACCOUNTS } from '../constants/staff.js'
import { AVATAR_COLORS } from '../constants/user.js'
import { addEvent, blankOrder, clearSecrets, goodsSnapshot, pickOrderType } from './orders.js'
import { buildCards, buildCatalog, buildDemoServices, DEFAULT_SETTINGS, mulberry32, SEED, SERVICE_KINDS, SERVICES } from './seed.js'
import { makeStaff } from './staff.js'
import { populateDemoOrders, seedDemoFamilies } from './demoCatalog.js'
import { ALNUM, DAY, DIGITS, HOUR, LOWER, makeRandStr, MINUTE, orderStamp } from './util.js'

export const CURRENT_USER_ID = '10001' // 商城里唯一的真实用户（还没做买家登录）

export const DEFAULT_PROFILE = {
  id: CURRENT_USER_ID,
  nickname: '小店顾客',
  avatarColor: AVATAR_COLORS[0],
  phone: '',
  email: '',
  bio: '',
  joinedAt: Date.UTC(2026, 0, 1),
  status: 'active', // active | disabled（被后台禁止下单）
  adminRemark: '',
}

const DEMO_USER_COUNT = 80

const NICK_PRE = ['小', '阿', '老', '大', '', '', '']
const NICK_MID = ['鹿', '星', '橙', '木', '风', '禾', '柚', '杰', '琪', '舟', '鱼', '桃', '岚', '森', '乐', '安', '晴', '可', '洛', '白', '糖', '米', '豆', '熊']
const NICK_SUF = ['', '', '', '同学', '酱', '仔', '不吃香菜', '在摸鱼', '爱学习', '今天早睡', '2026', 'Coco', 'momo', '_Lee', '的小号']
const BIOS = ['烽火地带常驻', '学生党，周末开黑', '上班族，只在晚上玩', '三角洲跑刀仔', '喜欢全面战场', '找队友一起开黑']
const REFUND_REASONS = ['等太久了，不想要了', '服务不满意', '买错了 / 不想要了', '临时有事，玩不了了']
const DECLINE_REASONS = ['这个时间段有别的单了', '这个段位我打不了，换个大神吧', '临时有事，抱歉']
const REJECT_REASONS = ['截图看不到战绩，请补一张结算截图', '服务记录不完整，请核对后再报']

const SERVERS = ['PC 国服', '手游 微信区', '手游 QQ 区']
const RANKS = ['铂金', '钻石', '黑鹰', '巅峰']
const WANTS = ['熟悉模式规则', '小队沟通与配合', '复盘最近的对局', '']

// 通过稳定编号找到服务种类，商品改名不影响演示订单。
const KIND_BY_ID = new Map(Object.values(SERVICES).flat().map(([id, kind]) => [id, kind]))
const REPORT_TEXT = {
  fun: (q) => `已完成 ${q} 小时陪玩，全程语音组队。`,
  team: (q) => `已完成 ${q} 小时组队陪玩，结束时间已和买家核对。`,
  match: (q) => `已完成 ${q} 局组队服务，局数已核对。`,
  teach: (q) => `已完成 ${q} 小时一对一教学，复盘笔记已发给买家。`,
  boost: (q) => `已完成 ${q} 局代练，已退出游戏账号。`,
}

// 客服的联系方式、打手擅长的玩法和接单状态。
const STAFF_EXTRA = {
  kefu1: { contact: '微信 xd-xiaomei' },
  kefu2: { contact: '微信 xd-ajie' },
  dashou1: { games: ['df-secret', 'df-top', 'df-peak', 'df-blast'], maxActive: 6, online: true },
  dashou2: { games: ['df-secret', 'df-blast', 'df-war'], maxActive: 3, online: true },
  dashou3: { games: ['df-top', 'df-peak', 'df-blast'], maxActive: 3, online: false },
  dashou4: { games: ['df-secret', 'df-trio', 'df-war'], maxActive: 3, online: true },
  dashou5: { games: ['df-top', 'df-peak', 'df-war'], maxActive: 3, online: true },
  dashou6: { games: ['df-secret', 'df-top', 'df-trio'], maxActive: 2, online: false },
}

/** 演示员工：管理员、两个客服、六个打手（账号密码见 constants/staff.js） */
export function buildStaff(t) {
  const randStr = makeRandStr(mulberry32(SEED + 5))
  return DEMO_ACCOUNTS.map((a, i) =>
    makeStaff({ id: `s${i + 1}`, username: a.username, name: a.name, role: a.role, createdAt: t - 150 * DAY, ...STAFF_EXTRA[a.username] }, a.password, randStr),
  )
}

function buildUsers(rng, randStr, t) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)]
  const users = [{ ...DEFAULT_PROFILE }]
  const seen = new Set([DEFAULT_PROFILE.nickname])
  for (let i = 0; i < DEMO_USER_COUNT; i++) {
    const id = String(10002 + i)
    let nickname = pick(NICK_PRE) + pick(NICK_MID) + pick(NICK_SUF)
    if (Array.from(nickname).length < 2) nickname += pick(NICK_MID)
    while (seen.has(nickname)) nickname += randStr(1, DIGITS)
    seen.add(nickname)
    users.push({
      id,
      nickname,
      avatarColor: pick(AVATAR_COLORS),
      phone: rng() < 0.7 ? `100${randStr(8, DIGITS)}` : '', // 100 号段不存在，不会撞上真号码
      email: rng() < 0.35 ? `user${id}@example.com` : '',
      bio: rng() < 0.3 ? pick(BIOS) : '',
      joinedAt: Math.round(t - 180 * DAY * (1 - Math.sqrt(rng()))), // 越近注册的人越多
      status: 'active',
      adminRemark: '',
    })
  }
  // 两个被限制下单的演示用户
  Object.assign(users[6], { status: 'disabled', adminRemark: '服务完成后恶意申请退款，已限制下单' })
  Object.assign(users[47], { status: 'disabled', adminRemark: '疑似批量注册' })
  return users
}

const brief = (text) => (Array.from(text).length > 20 ? `${Array.from(text).slice(0, 20).join('')}…` : text)

// 保持原有时间线的随机调用顺序，供升级时精确复现 v9 订单，避免覆盖任何已操作过的记录。
// 实际展示的商品、档位、价格和报单内容由 populateDemoOrders 按当前在售目录填入。
function buildTimeline(users, goods, staff, rng, randStr, t) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)]
  const between = (a, b) => a + Math.round(rng() * (b - a))
  const byName = (username) => staff.find((s) => s.username === username)
  const csList = staff.filter((s) => s.role === 'cs')
  const boosters = staff.filter((s) => s.role === 'booster')
  const boosterFor = (catId, not = '') => {
    const fit = boosters.filter((b) => b.games.includes(catId) && b.id !== not)
    return pick(fit.length ? fit : boosters.filter((b) => b.id !== not))
  }
  const goodsById = new Map(goods.map((g) => [g.id, g]))
  const pricey = goods.slice().sort((a, b) => b.price - a.price).slice(0, 4)
  const types = DEFAULT_SETTINGS.orderTypes
  const orders = []
  const images = []
  const ids = new Set()
  const end = t - 20 * MINUTE

  function newId(ts) {
    let id
    do id = `${orderStamp(ts)}${randStr(4, DIGITS)}`
    while (ids.has(id))
    ids.add(id)
    return id
  }

  function fakeValue(label, user) {
    if (label === '游戏区服') return pick(SERVERS)
    if (label === '游戏昵称') return `${Array.from(user.nickname).slice(0, 5).join('')}${randStr(2, DIGITS)}`
    if (label === '当前段位') return pick(RANKS)
    if (label === '想学的内容') return pick(WANTS)
    if (label === '游戏账号') return randStr(9, DIGITS)
    if (label === '游戏密码') return randStr(10, ALNUM)
    if (label === 'QQ / 微信') return rng() < 0.5 ? `QQ ${randStr(9, DIGITS)}` : `微信 wx_${randStr(6, LOWER)}`
    return ''
  }

  function newOrder(user, g, created, qty) {
    const o = blankOrder({
      id: newId(created),
      userId: user.id,
      goods: goodsSnapshot(g),
      quantity: qty,
      amount: g.price * qty,
      form: g.deliver.form.map((f) => ({ label: f.label, value: fakeValue(f.label, user), visible: f.visible })),
      createdAt: created,
      expireAt: created + DEFAULT_SETTINGS.payTimeoutMin * MINUTE,
    })
    const type = pickOrderType(types, g.deliver.orderType)
    Object.assign(o, { orderType: type.id, orderTypeName: type.name, ratio: type.ratio })
    addEvent(o, created, '提交订单')
    return o
  }

  function pay(o, at) {
    o.paidAt = at
    addEvent(o, at, '支付成功')
  }

  function demoImage(o, at, title, hue) {
    const id = `m${randStr(10, ALNUM)}`
    images.push({ id, orderId: o.id, image: { ph: { hue, title, sub: '演示截图', mark: '图' }, w: 750, h: 420 }, createdAt: at })
    return id
  }

  // 服务单一步步往下走（和 orders.js 里的真实操作一样记处理记录）；时间由调用方给
  const step = {
    queue(o, at) {
      Object.assign(o, { status: S.DISPATCHING, stateAt: at })
      addEvent(o, at, '等待客服派单', { buyer: '正在为你安排打手' })
    },
    dispatch(o, at, cs, b, note = '') {
      Object.assign(o, { status: S.ASSIGNED, csId: cs.id, boosterId: b.id, dispatchNote: note, dispatchedAt: at, stateAt: at })
      addEvent(o, at, `派单给打手 ${b.name}`, { by: cs, kind: 'dispatch', buyer: '客服已为你安排打手' })
    },
    decline(o, at, b, reason) {
      Object.assign(o, { status: S.DISPATCHING, boosterId: '', dispatchedAt: null, stateAt: at })
      addEvent(o, at, `拒单：${reason}`, { by: b, kind: 'decline', buyer: '正在为你重新安排打手' })
    },
    accept(o, at, b) {
      Object.assign(o, { status: S.SERVING, acceptedAt: at, stateAt: at })
      addEvent(o, at, '接单', { by: b, kind: 'accept', buyer: '打手已接单，开始服务' })
    },
    report(o, at, b, text, imageIds = []) {
      o.reports.push({ at, text, imageIds, rejectedAt: null, rejectReason: '' })
      Object.assign(o, { status: S.CONFIRMING, stateAt: at })
      addEvent(o, at, `报单：${brief(text)}`, { by: b, kind: 'report', buyer: '服务已完成，等待客服核对' })
    },
    reject(o, at, cs, reason) {
      Object.assign(o.reports[o.reports.length - 1], { rejectedAt: at, rejectReason: reason })
      Object.assign(o, { status: S.SERVING, stateAt: at })
      addEvent(o, at, `驳回报单：${reason}`, { by: cs, kind: 'reject', buyer: '客服核对后，打手继续服务' })
    },
    confirm(o, at, cs) {
      Object.assign(o, { status: S.COMPLETED, deliveredAt: at, stateAt: at })
      clearSecrets(o)
      addEvent(o, at, '确认完成', { by: cs, kind: 'confirm', buyer: '订单已完成' })
    },
    refund(o, at, reason) {
      Object.assign(o, { refundFrom: o.status, status: S.REFUNDING, refundRequestedAt: at, refundReason: reason })
      addEvent(o, at, `申请退款：${reason}`)
    },
    refunded(o, at, by) {
      Object.assign(o, { status: S.REFUNDED, refundedAt: at, refundFrom: null })
      clearSecrets(o)
      addEvent(o, at, '商家同意退款，款项原路退回', { by })
    },
  }

  function qtyFor(g) {
    const { min, unit } = g.deliver
    const extra = Math.floor(rng() * (unit === '小时' ? 3 : 5))
    return Math.min(g.limit, min + extra)
  }

  /** 服务单依次派单、接单、报单、确认，偶尔会遇到拒单或驳回。 */
  function doneService(user, g, created, qty) {
    const kind = KIND_BY_ID.get(g.id)
    const o = newOrder(user, g, created, qty)
    let at = created + between(30_000, 240_000)
    pay(o, at)
    step.queue(o, at)
    const cs = pick(csList)
    let b = boosterFor(g.categoryId)
    at += between(3, 40) * MINUTE
    step.dispatch(o, at, cs, b)
    if (rng() < 0.1) {
      at += between(5, 20) * MINUTE
      step.decline(o, at, b, pick(DECLINE_REASONS))
      b = boosterFor(g.categoryId, b.id)
      at += between(3, 15) * MINUTE
      step.dispatch(o, at, cs, b)
    }
    at += between(2, 25) * MINUTE
    step.accept(o, at, b)
    at += Math.round(SERVICE_KINDS[kind].minutes * qty * (0.8 + rng() * 0.5)) * MINUTE
    step.report(o, at, b, REPORT_TEXT[kind](qty))
    if (rng() < 0.08) {
      at += between(10, 40) * MINUTE
      step.reject(o, at, cs, pick(REJECT_REASONS))
      at += between(20, 60) * MINUTE
      step.report(o, at, b, `已补充：${REPORT_TEXT[kind](qty)}`)
    }
    at += between(5, 90) * MINUTE
    step.confirm(o, at, cs)
    return at < end ? o : null
  }

  /** 没做完就退款的服务单：等派单时或服务中申请，客服同意 */
  function refundedService(user, g, created, qty) {
    const o = newOrder(user, g, created, qty)
    let at = created + between(30_000, 240_000)
    pay(o, at)
    step.queue(o, at)
    const cs = pick(csList)
    if (rng() < 0.5) {
      at += between(20, 90) * MINUTE
    } else {
      const b = boosterFor(g.categoryId)
      at += between(3, 30) * MINUTE
      step.dispatch(o, at, cs, b)
      at += between(2, 20) * MINUTE
      step.accept(o, at, b)
      at += between(10, 50) * MINUTE
    }
    step.refund(o, at, pick(REFUND_REASONS))
    at += between(10, 120) * MINUTE
    step.refunded(o, at, cs)
    return at < end ? o : null
  }

  function cancelledOrder(user, g, created, qty) {
    const o = newOrder(user, g, created, qty)
    const timeout = rng() < 0.6
    o.status = S.CANCELLED
    o.cancelledAt = timeout ? o.expireAt : created + between(0, 10) * MINUTE
    o.cancelReason = timeout ? '超时未支付，系统自动取消' : '用户主动取消'
    clearSecrets(o)
    addEvent(o, o.cancelledAt, o.cancelReason)
    return o
  }

  // ---------- 历史订单 ----------
  // 先给每个人定好买几单（单独一轮掷骰，调参数时人群构成不会跟着订单细节乱变）
  // 少数人买得多：25% 只注册没买过，7% 大户，22% 常客；其余偶尔买，其中约 2/3 只买过一次
  const plans = users
    .filter((u) => u.id !== CURRENT_USER_ID)
    .map((u) => {
      const r = rng()
      const n = rng()
      const whale = r >= 0.25 && r < 0.32
      let count
      if (r < 0.25) count = 0
      else if (whale) count = 20 + Math.floor(n * 17)
      else if (r < 0.54) count = 8 + Math.floor(n * 11)
      else count = n < 0.65 ? 1 : 2 + Math.floor(((n - 0.65) / 0.35) * 4)
      return { u, whale, count }
    })

  for (const { u, whale, count: planned } of plans) {
    const start = u.joinedAt + HOUR
    if (end <= start) continue
    const count = Math.min(planned, 1 + Math.floor((end - start) / (1.5 * DAY))) // 注册没几天的人买不了那么多
    for (let k = 0; k < count; k++) {
      const created = Math.round(start + (end - start) * Math.pow(rng(), 0.6)) // 越近的订单越多
      const g = pick(whale && rng() < 0.7 ? pricey : goods)
      const qty = qtyFor(g)
      const roll = rng()
      let o
      if (roll < 0.08) o = cancelledOrder(u, g, created, qty)
      else o = roll < 0.13 ? refundedService(u, g, created, qty) : doneService(u, g, created, qty)
      if (o) orders.push(o)
    }
  }

  // ---------- 正在流转的单：保证派单台四列、打手 dashou1 的每个页签都有东西 ----------
  const me = users.find((u) => u.id === CURRENT_USER_ID)
  const buyers = users.filter((u) => u.id !== CURRENT_USER_ID && u.status === 'active' && u.joinedAt < t - 5 * DAY)
  const someone = () => pick(buyers)
  const [kefu1, kefu2] = [byName('kefu1'), byName('kefu2')]
  const [d1, d2, d3, d4, d5] = ['dashou1', 'dashou2', 'dashou3', 'dashou4', 'dashou5'].map(byName)
  const ago = (min) => t - min * MINUTE
  const scenarios = new Map()
  const live = (user, goodsId, qty, createdMinAgo, productId, optionId, quantity = 1) => {
    const g = goodsById.get(goodsId)
    const o = newOrder(user, g, ago(createdMinAgo), qty)
    pay(o, o.createdAt + MINUTE)
    step.queue(o, o.paidAt)
    orders.push(o)
    scenarios.set(o.id, { productId, optionId, quantity })
    return o
  }

  // 待派单：刚付款、等待近一小时、曾被拒单且等待超过两小时。
  live(someone(), 'g1101', 2, 9, 'secret-01', 'p04')
  const war = live(someone(), 'g1012', 1, 52, 'g1012')
  scenarios.get(war.id).preferred = [d2.id]
  const c = live(someone(), 'g1009', 5, 185, 'top-01', 'p04')
  scenarios.get(c.id).preferred = [d1.id, d5.id]
  step.dispatch(c, ago(175), kefu1, d3)
  step.decline(c, ago(150), d3, DECLINE_REASONS[1])

  // 待接单
  step.dispatch(live(someone(), 'g1007', 2, 20, 'peak-01', 'p06', 2), ago(12), kefu1, d1, '买家希望全程语音，进队前先确认时间')
  step.dispatch(live(someone(), 'g1009', 6, 60, 'top-02', 'p03'), ago(41), kefu2, d5)
  step.dispatch(live(someone(), 'g1010', 1, 30, 'secret-02', 'p02'), ago(22), kefu1, d2)

  // 当前顾客的两笔示例金额仍为 60 和 64 元，不占用首单体验名额。
  const g = live(me, 'g1009', 4, 70, 'blast-01', 'p04')
  step.dispatch(g, ago(60), kefu1, d1, '完成后请附上对局记录')
  step.accept(g, ago(48), d1)
  const h = live(someone(), 'g1102', 4, 200, 'secret-03', 'p03')
  step.dispatch(h, ago(190), kefu2, d1)
  step.accept(h, ago(180), d1)
  step.report(h, ago(45), d1, REPORT_TEXT.match(4))
  step.reject(h, ago(25), kefu2, REJECT_REASONS[0])
  const i = live(someone(), 'g1011', 3, 90, 'trio-01', 'p01')
  step.dispatch(i, ago(80), kefu2, d4)
  step.accept(i, ago(70), d4)

  // 待确认：dashou1 刚报单（带两张截图），dashou5 等了快一小时。
  const j = live(someone(), 'g1008', 1, 120, 'top-01', 'p05')
  step.dispatch(j, ago(110), kefu1, d1)
  step.accept(j, ago(100), d1)
  step.report(j, ago(16), d1, REPORT_TEXT.teach(1), [demoImage(j, ago(16), '教学录屏截图', 157), demoImage(j, ago(16), '复盘笔记', 200)])
  const k = live(someone(), 'g1007', 2, 200, 'top-03', 'p01')
  step.dispatch(k, ago(190), kefu2, d5)
  step.accept(k, ago(180), d5)
  step.report(k, ago(52), d5, REPORT_TEXT.team(2), [demoImage(k, ago(52), '结算截图', 330)])

  // 服务中申请退款：dashou1 那边显示「暂停服务」。
  const l = live(someone(), 'g1101', 2, 150, 'blast-01', 'p07', 2)
  step.dispatch(l, ago(140), kefu2, d1)
  step.accept(l, ago(95), d1)
  step.refund(l, ago(25), REFUND_REASONS[0])

  // 10001 两天前完成的陪玩单：买家能看到完成说明和截图。
  const m = live(me, 'g1101', 2, 2 * 24 * 60 + 300, 'g1010', '', 2)
  step.dispatch(m, m.paidAt + 6 * MINUTE, kefu1, d1)
  step.accept(m, m.paidAt + 15 * MINUTE, d1)
  const mReport = m.acceptedAt + 125 * MINUTE
  step.report(m, mReport, d1, REPORT_TEXT.fun(2), [demoImage(m, mReport, '开黑结算截图', 157)])
  step.confirm(m, mReport + 20 * MINUTE, kefu1)

  // 已完成后申请售后，等待客服审核。
  const after = doneService(someone(), goodsById.get('g1010'), t - 30 * HOUR, 2)
  if (after) {
    step.refund(after, ago(180), '服务不满意')
    orders.push(after)
    scenarios.set(after.id, { productId: 'g1010', quantity: 2 })
  }

  return { orders: orders.sort((a, b) => b.createdAt - a.createdAt), images, scenarios }
}

export function demoUsers(t) {
  const userRng = mulberry32(SEED + 3)
  return buildUsers(userRng, makeRandStr(userRng), t)
}

// 员工或商品的创建时间可能早于目录升级，使用随机种子固定的演示顾客注册时间反推建库时刻。
export function demoStartTime(users) {
  const joined = new Map(users.map((u) => [u.id, u.joinedAt]))
  const counts = new Map()
  for (const u of demoUsers(0).slice(1)) {
    const t = joined.get(u.id) - u.joinedAt
    if (!Number.isSafeInteger(t) || t <= 0) continue
    counts.set(t, (counts.get(t) || 0) + 1)
    if (counts.get(t) >= 3) return t
  }
  return null
}

// v9 数据迁移按原始事件逐项比对。当前示例的报单审核人由 populateDemoOrders 设置。
export function demoTimeline(t) {
  const users = demoUsers(t)
  const staff = buildStaff(t)
  const orderRng = mulberry32(SEED + 4)
  return { users, ...buildTimeline(users, buildDemoServices(t), staff, orderRng, makeRandStr(orderRng), t) }
}

/** 只用当前可售服务生成订单快照。传入空目录时也不会退回旧商品。 */
export function buildDemoHistory(goods, staff, t, settings = DEFAULT_SETTINGS) {
  const timeline = demoTimeline(t)
  const data = populateDemoOrders(timeline, goods, staff, settings)
  seedDemoFamilies(data.users.filter((u) => u.id !== CURRENT_USER_ID), data.orders, staff, settings, t)
  return data
}

/** 新店和重置后的店铺都从空订单开始。 */
export function buildInitialData(t) {
  const { categories, goods, banners } = buildCatalog(t - 200 * DAY)
  const cards = buildCards(goods, t)
  const staff = buildStaff(t)
  const settings = { ...DEFAULT_SETTINGS, orderTypes: DEFAULT_SETTINGS.orderTypes.map((x) => ({ ...x })) }
  return { settings, categories, goods, banners, cards, users: [{ ...DEFAULT_PROFILE }], orders: [], staff, images: [] }
}

/** 仅供显式要求旧版完整示例的测试使用。 */
export function buildDemoData(t) {
  const data = buildInitialData(t)
  return { ...data, ...buildDemoHistory(data.goods, data.staff, t, data.settings) }
}
