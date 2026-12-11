// 演示用户、员工和订单：让后台概览、用户页、派单台、打手工作台一打开就有数可看。
// 固定种子生成，时间以「第一次打开的那一刻」为准往前排。
// 历史订单大多属于其他演示用户；商城当前用户 10001 只有两笔（一笔服务中的代练、一笔已完成的陪玩），方便看买家视角。
import { ORDER_STATUS as S } from '../constants/order.js'
import { DEMO_ACCOUNTS } from '../constants/staff.js'
import { AVATAR_COLORS } from '../constants/user.js'
import { addEvent, blankOrder, clearSecrets, goodsSnapshot, pickOrderType } from './orders.js'
import { buildCards, buildCatalog, DEFAULT_SETTINGS, fakeCardValues, GAME_DEFS, mulberry32, SEED, SERVICE_KINDS } from './seed.js'
import { makeStaff } from './staff.js'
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
const BIOS = ['王者荣耀老玩家', '学生党，周末开黑', '上班族，只在晚上玩', '三角洲跑刀仔', '原神深渊苦手', '只想安静地上分']
const REFUND_REASONS = ['等太久了，不想要了', '服务不满意', '买错了 / 不想要了', '临时有事，玩不了了']
const DECLINE_REASONS = ['这个时间段有别的单了', '这个段位我打不了，换个大神吧', '临时有事，抱歉']
const REJECT_REASONS = ['截图看不到战绩，请补一张结算截图', '星数和下单的对不上，请核对后再报']

// 下单信息的演示值
const SERVERS = {
  c11: ['微信区', 'QQ 区'],
  c12: ['微信区', 'QQ 区'],
  c13: ['艾欧尼亚', '黑色玫瑰', '祖安', '诺克萨斯'],
  c14: ['天空岛', '世界树'],
  c15: ['PC 国服', '手游 微信区', '手游 QQ 区'],
  c16: ['国服'],
  c17: ['微信区', 'QQ 区'],
  c18: ['国服'],
}
const RANKS = {
  c11: ['钻石', '星耀', '王者 8 星', '王者 25 星'],
  c12: ['铂金', '钻石', '皇冠', '王牌'],
  c13: ['黄金', '铂金', '翡翠', '钻石'],
  c15: ['铂金', '钻石', '黑鹰', '巅峰'],
  c16: ['白银', '黄金', '宗师', '无尘'],
  c17: ['黄金', '铂金', '钻石', '大师'],
  c18: ['黄金', '铂金', '钻石', '超凡'],
}
const WANTS = ['对线细节', '团战站位', '意识和运营', '']

// 打手报单的说明（按服务种类）
const REPORT_TEXT = {
  fun: (q) => `陪玩 ${q} 小时，全程语音开黑，老板玩得很开心`,
  carry: (q) => `技术陪玩 ${q} 小时，${q + 2} 胜 ${Math.max(1, q - 1)} 负，段位往上走了`,
  match: (q) => `双排 ${q} 局，赢了 ${Math.ceil(q * 0.6)} 局，结算截图已传`,
  teach: (q) => `教学 ${q} 小时，讲了对线和团战站位，复盘笔记已经发给老板`,
  boost: (q) => `已代练 ${q} 星，账号已退出登录，请老板改一下密码`,
  job: () => '代打完成，奖励已领取，结算截图已传',
}

// 商品标题 → 服务种类
const KIND_BY_TITLE = new Map(GAME_DEFS.flatMap((g) => g.services.map(([kind, name]) => [`${g.name} · ${name}`, kind])))

// 员工的演示资料：客服的联系方式（买家看得到）、打手擅长的游戏和接单状态
const STAFF_EXTRA = {
  kefu1: { contact: '微信 xd-xiaomei' },
  kefu2: { contact: '微信 xd-ajie' },
  dashou1: { games: ['c11', 'c13', 'c18'], maxActive: 6, online: true },
  dashou2: { games: ['c12', 'c15'], maxActive: 3, online: true },
  dashou3: { games: ['c14', 'c16', 'c13'], maxActive: 3, online: false },
  dashou4: { games: ['c11', 'c17', 'c12'], maxActive: 3, online: true },
  dashou5: { games: ['c13', 'c18', 'c15'], maxActive: 3, online: true },
  dashou6: { games: ['c14', 'c16', 'c11'], maxActive: 2, online: false },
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

function buildOrders(users, goods, staff, rng, randStr, t) {
  const pick = (arr) => arr[Math.floor(rng() * arr.length)]
  const between = (a, b) => a + Math.round(rng() * (b - a))
  const byName = (username) => staff.find((s) => s.username === username)
  const csList = staff.filter((s) => s.role === 'cs')
  const boosters = staff.filter((s) => s.role === 'booster')
  const boosterFor = (catId, not = '') => {
    const fit = boosters.filter((b) => b.games.includes(catId) && b.id !== not)
    return pick(fit.length ? fit : boosters.filter((b) => b.id !== not))
  }
  const byTitle = (title) => goods.find((g) => g.title === title)
  const pricey = goods.slice().sort((a, b) => b.price - a.price).slice(0, 12)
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

  function fakeValue(label, catId, user) {
    if (label === '游戏区服') return pick(SERVERS[catId] || ['国服'])
    if (label === '游戏昵称') return `${Array.from(user.nickname).slice(0, 5).join('')}${randStr(2, DIGITS)}`
    if (label === '当前段位') return pick(RANKS[catId] || ['黄金', '铂金', '钻石'])
    if (label === '想学的内容') return pick(WANTS)
    if (label === '游戏账号' || label === '游戏 UID') return randStr(9, DIGITS)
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
      form: (g.deliver.form || []).map((f) => ({ label: f.label, value: fakeValue(f.label, g.categoryId, user), visible: f.visible })),
      createdAt: created,
      expireAt: created + 15 * MINUTE,
    })
    if (g.deliver.mode === 'service') {
      const type = pickOrderType(types, g.deliver.orderType)
      Object.assign(o, { orderType: type.id, orderTypeName: type.name, ratio: type.ratio })
    }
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

  const kindOf = (g) => KIND_BY_TITLE.get(g.title) || 'fun'

  function qtyFor(g) {
    if (g.deliver.mode === 'fixed') return 1
    if (g.deliver.mode !== 'service') return rng() < 0.85 ? 1 : 2
    const unit = g.deliver.unit
    if (unit === '小时') return 1 + Math.floor(rng() * 3)
    if (unit === '局') return 2 + Math.floor(rng() * 5)
    if (unit === '星') return Math.max(g.deliver.min || 1, 3 + Math.floor(rng() * 10))
    return 1
  }

  /** 走完全程的服务单：派单（偶尔被拒一次换人）→ 接单 → 报单（偶尔被驳回一次）→ 确认；来不及在「现在」之前做完的不要 */
  function doneService(user, g, created, qty) {
    const kind = kindOf(g)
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

  function deliverables(g, qty) {
    if (g.deliver.mode === 'fixed') return [{ title: '', fields: g.deliver.content.map((f) => ({ ...f })) }]
    return Array.from({ length: qty }, (_, i) => {
      const values = fakeCardValues(g.deliver.fields, randStr)
      return { title: qty > 1 ? `第 ${i + 1} 份` : '', fields: g.deliver.fields.map((label, j) => ({ label, value: values[j] })) }
    })
  }

  /** 卡密 / 固定内容 / 人工发货的已付款订单；status 决定走到哪一步 */
  function goodsOrder(user, g, created, qty, status) {
    const o = newOrder(user, g, created, qty)
    pay(o, Math.min(end, created + between(30_000, 240_000)))
    if (status === S.DELIVERING) {
      o.status = S.DELIVERING
      addEvent(o, o.paidAt, '等待商家发货')
      return o
    }
    const manual = g.deliver.mode === 'manual'
    o.deliveredAt = manual ? Math.min(end, o.paidAt + between(20, 90) * MINUTE) : o.paidAt
    o.deliverables = deliverables(g, qty)
    o.status = S.COMPLETED
    clearSecrets(o)
    addEvent(o, o.deliveredAt, manual ? '商家已发货' : '已自动发货', manual ? { by: pick(csList) } : {})
    if (status !== S.REFUNDED) return o
    const requestedAt = Math.min(end, o.deliveredAt + between(1, 30) * HOUR)
    const doneAt = requestedAt + between(2, 20) * HOUR
    if (doneAt >= end) return o // 来不及退完的就当没退
    step.refund(o, requestedAt, pick(REFUND_REASONS))
    step.refunded(o, doneAt, pick(csList))
    return o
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
      else if (g.deliver.mode === 'service') o = roll < 0.13 ? refundedService(u, g, created, qty) : doneService(u, g, created, qty)
      else o = goodsOrder(u, g, created, qty, roll < 0.13 ? S.REFUNDED : S.COMPLETED)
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
  const live = (user, title, qty, createdMinAgo) => {
    const g = byTitle(title)
    const o = newOrder(user, g, ago(createdMinAgo), qty)
    pay(o, o.createdAt + MINUTE)
    step.queue(o, o.paidAt)
    orders.push(o)
    return o
  }

  // 待派单：刚付款的、等了快一小时的、被打手拒过一次的（等了两个多小时，标红）
  live(someone(), '王者荣耀 · 娱乐陪玩', 2, 9)
  live(someone(), '原神 · 深渊满星代打', 1, 52)
  const c = live(someone(), '英雄联盟 · 段位代练', 5, 185)
  step.dispatch(c, ago(175), kefu1, d3)
  step.decline(c, ago(150), d3, DECLINE_REASONS[1])

  // 待接单
  step.dispatch(live(someone(), '王者荣耀 · 技术上分陪玩', 2, 20), ago(12), kefu1, d1, '老板想练打野，带一带节奏')
  step.dispatch(live(someone(), '无畏契约 · 段位代练', 6, 60), ago(41), kefu2, d5)
  step.dispatch(live(someone(), '和平精英 · 娱乐陪玩', 1, 30), ago(22), kefu1, d2)

  // 进行中：10001 的代练单（dashou1 能看到账号密码）；一单被驳回过；dashou4 一单
  const g = live(me, '英雄联盟 · 段位代练', 4, 70)
  step.dispatch(g, ago(60), kefu1, d1, '老板白天上班，晚上 10 点前打完')
  step.accept(g, ago(48), d1)
  const h = live(someone(), '王者荣耀 · 巅峰赛双排', 4, 200)
  step.dispatch(h, ago(190), kefu2, d1)
  step.accept(h, ago(180), d1)
  step.report(h, ago(45), d1, REPORT_TEXT.match(4))
  step.reject(h, ago(25), kefu2, REJECT_REASONS[0])
  const i = live(someone(), '金铲铲之战 · 双人陪玩', 3, 90)
  step.dispatch(i, ago(80), kefu2, d4)
  step.accept(i, ago(70), d4)

  // 待确认：dashou1 刚报单（带两张截图）；dashou5 等了快一小时
  const j = live(someone(), '王者荣耀 · 英雄教学', 1, 120)
  step.dispatch(j, ago(110), kefu1, d1)
  step.accept(j, ago(100), d1)
  step.report(j, ago(16), d1, REPORT_TEXT.teach(1), [demoImage(j, ago(16), '教学录屏截图', 20), demoImage(j, ago(16), '复盘笔记', 200)])
  const k = live(someone(), '无畏契约 · 技术陪玩', 2, 200)
  step.dispatch(k, ago(190), kefu2, d5)
  step.accept(k, ago(180), d5)
  step.report(k, ago(52), d5, REPORT_TEXT.carry(2), [demoImage(k, ago(52), '结算截图', 330)])

  // 服务中申请退款：dashou1 那边显示「暂停服务」
  const l = live(someone(), '无畏契约 · 娱乐陪玩', 2, 150)
  step.dispatch(l, ago(140), kefu2, d1)
  step.accept(l, ago(95), d1)
  step.refund(l, ago(25), REFUND_REASONS[0])

  // 10001 两天前完成的陪玩单：买家能看到完成说明和截图
  const m = live(me, '王者荣耀 · 娱乐陪玩', 2, 2 * 24 * 60 + 300)
  step.dispatch(m, m.paidAt + 6 * MINUTE, kefu1, d1)
  step.accept(m, m.paidAt + 15 * MINUTE, d1)
  const mReport = m.acceptedAt + 125 * MINUTE
  step.report(m, mReport, d1, REPORT_TEXT.fun(2), [demoImage(m, mReport, '开黑结算截图', 18)])
  step.confirm(m, mReport + 20 * MINUTE, kefu1)

  // 待发货：两笔代充；售后：两笔完成后申请退款的（一笔服务、一笔点卡）
  const topups = goods.filter((x) => x.deliver.mode === 'manual')
  for (const [hoursAgo, x] of [[3, topups[0]], [26, topups[1]]]) orders.push(goodsOrder(someone(), x, t - hoursAgo * HOUR, 1, S.DELIVERING))
  const after = doneService(someone(), byTitle('三角洲行动 · 跑刀陪玩'), t - 30 * HOUR, 2)
  if (after) {
    step.refund(after, ago(180), '服务不满意')
    orders.push(after)
  }
  const card = goodsOrder(someone(), goods.find((x) => x.deliver.mode === 'card'), t - 7 * HOUR, 1, S.COMPLETED)
  step.refund(card, ago(300), '兑换码无法使用')
  orders.push(card)

  return { orders: orders.sort((a, b) => b.createdAt - a.createdAt), images }
}

/** 演示用户 + 历史订单 + 报单截图（t = 第一次打开的时间） */
export function buildDemoHistory(goods, staff, t) {
  const userRng = mulberry32(SEED + 3)
  const users = buildUsers(userRng, makeRandStr(userRng), t)
  const orderRng = mulberry32(SEED + 4)
  const { orders, images } = buildOrders(users, goods, staff, orderRng, makeRandStr(orderRng), t)
  return { users, orders, images }
}

/** 全部初始数据 */
export function buildInitialData(t) {
  const { categories, goods, banners } = buildCatalog(t - 200 * DAY)
  const cards = buildCards(goods, t)
  const staff = buildStaff(t)
  const { users, orders, images } = buildDemoHistory(goods, staff, t)
  const settings = { ...DEFAULT_SETTINGS, orderTypes: DEFAULT_SETTINGS.orderTypes.map((x) => ({ ...x })) }
  return { settings, categories, goods, banners, cards, users, orders, staff, images }
}
