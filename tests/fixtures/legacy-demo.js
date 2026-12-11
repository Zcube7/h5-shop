// 测试夹具：加陪玩服务之前的演示用户和历史订单，原样冻结（配合 legacy-seed.js）。
// 演示用户和历史订单：让后台的概览、用户页、VIP 分层一打开就有数可看。
// 固定种子生成，时间以「第一次打开的那一刻」为准往前排。
// 这些订单属于其他演示用户，不会出现在商城「我的订单」里。
import { ORDER_STATUS as S } from '../../src/constants/order.js'
import { AVATAR_COLORS } from '../../src/constants/user.js'
import { addEvent, blankOrder, goodsSnapshot } from '../../src/mock/orders.js'
import { buildCards, buildCatalog, DEFAULT_SETTINGS, fakeCardValues, MANUAL_GOODS, mulberry32, SEED } from './legacy-seed.js'
import { DAY, DIGITS, HOUR, makeRandStr, MINUTE, orderStamp } from '../../src/mock/util.js'

export const CURRENT_USER_ID = '10001' // 商城里唯一的真实用户（还没做登录）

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
const BIOS = ['设计师，常买字体和模板', '学生党，专业薅羊毛', '游戏玩家', '终身学习中', '摸鱼也要有仪式感']
const REFUND_REASONS = ['买错了 / 不想要了', '兑换码无法使用', '链接打不开或内容不对', '重复购买了']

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
  Object.assign(users[6], { status: 'disabled', adminRemark: '兑换码用掉后又申请退款，已限制下单' })
  Object.assign(users[47], { status: 'disabled', adminRemark: '疑似批量注册' })
  return users
}

function buildOrders(users, goods, rng, randStr, t) {
  const pricey = goods.slice().sort((a, b) => b.price - a.price).slice(0, 60)
  const manualGoods = goods.filter((g) => MANUAL_GOODS.includes(g.id))
  const orders = []
  const ids = new Set()
  const end = t - 20 * MINUTE

  function newId(ts) {
    let id
    do id = `${orderStamp(ts)}${randStr(4, DIGITS)}`
    while (ids.has(id))
    ids.add(id)
    return id
  }

  function deliverables(g, qty) {
    if (g.deliver.mode === 'fixed') return [{ title: '', fields: g.deliver.content.map((f) => ({ ...f })) }]
    return Array.from({ length: qty }, (_, i) => {
      const values = fakeCardValues(g.deliver.fields, randStr)
      return {
        title: qty > 1 ? `第 ${i + 1} 份` : '',
        fields: g.deliver.fields.map((label, j) => ({ label, value: values[j] })),
      }
    })
  }

  // 一笔已付款的订单；status 决定后续走到哪一步
  function paidOrder(user, g, created, qty, status) {
    const o = blankOrder({
      id: newId(created),
      userId: user.id,
      goods: goodsSnapshot(g),
      quantity: qty,
      amount: g.price * qty,
      createdAt: created,
      expireAt: created + 15 * MINUTE,
    })
    addEvent(o, created, '提交订单')
    o.paidAt = Math.min(end, created + Math.round(30_000 + rng() * 210_000))
    addEvent(o, o.paidAt, '支付成功')
    if (status === S.DELIVERING) {
      o.status = S.DELIVERING
      addEvent(o, o.paidAt, '等待商家发货')
      return o
    }
    const manual = g.deliver.mode === 'manual'
    o.deliveredAt = manual ? Math.min(end, o.paidAt + Math.round(HOUR + rng() * 2 * HOUR)) : o.paidAt
    o.deliverables = deliverables(g, qty)
    o.status = S.COMPLETED
    addEvent(o, o.deliveredAt, manual ? '商家已发货' : '已自动发货')
    if (status !== S.REFUNDING && status !== S.REFUNDED) return o
    const requestedAt = Math.min(end, o.deliveredAt + Math.round(HOUR + rng() * 30 * HOUR))
    const doneAt = requestedAt + Math.round(2 * HOUR + rng() * 20 * HOUR)
    const reason = REFUND_REASONS[Math.floor(rng() * REFUND_REASONS.length)]
    // 已退款的单要在「现在」之前退完；来不及的就当没退（待审核的退款只放下面固定的几笔）
    if (status === S.REFUNDED && doneAt >= end) return o
    o.refundRequestedAt = requestedAt
    o.refundReason = reason
    o.refundFrom = S.COMPLETED
    o.status = S.REFUNDING
    addEvent(o, requestedAt, `申请退款：${reason}`)
    if (status === S.REFUNDED) {
      o.status = S.REFUNDED
      o.refundedAt = doneAt
      o.refundFrom = null
      addEvent(o, doneAt, '商家同意退款，款项原路退回')
    }
    return o
  }

  function cancelledOrder(user, g, created, qty) {
    const o = blankOrder({
      id: newId(created),
      userId: user.id,
      goods: goodsSnapshot(g),
      quantity: qty,
      amount: g.price * qty,
      createdAt: created,
      expireAt: created + 15 * MINUTE,
      status: S.CANCELLED,
    })
    addEvent(o, created, '提交订单')
    const timeout = rng() < 0.6
    o.cancelledAt = timeout ? o.expireAt : created + Math.round(rng() * 10 * MINUTE)
    o.cancelReason = timeout ? '超时未支付，系统自动取消' : '用户主动取消'
    addEvent(o, o.cancelledAt, o.cancelReason)
    return o
  }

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
      const pool = whale && rng() < 0.7 ? pricey : goods
      const g = pool[Math.floor(rng() * pool.length)]
      const qty = g.deliver.mode === 'fixed' ? 1 : rng() < 0.85 ? 1 : rng() < 0.8 ? 2 : 3
      const roll = rng()
      if (roll < 0.08) orders.push(cancelledOrder(u, g, created, qty))
      else if (roll < 0.13) orders.push(paidOrder(u, g, created, qty, S.REFUNDED))
      else orders.push(paidOrder(u, g, created, qty, S.COMPLETED))
    }
  }

  // 保证后台待办里有东西可处理：2 笔待发货、3 笔退款申请
  const buyers = users.filter((u) => u.id !== CURRENT_USER_ID && u.status === 'active' && u.joinedAt < t - 5 * DAY)
  const someone = () => buyers[Math.floor(rng() * buyers.length)]
  for (const [hoursAgo, g] of [[3, manualGoods[0]], [26, manualGoods[1]]]) {
    orders.push(paidOrder(someone(), g, t - hoursAgo * HOUR, 1, S.DELIVERING))
  }
  for (const hoursAgo of [5, 20, 50]) {
    const g = goods[Math.floor(rng() * goods.length)]
    const o = paidOrder(someone(), g, t - hoursAgo * HOUR, 1, S.REFUNDING)
    // 申请时间放在发货后、现在之前
    o.refundRequestedAt = Math.min(end, o.deliveredAt + Math.round(30 * MINUTE + rng() * HOUR))
    o.events[o.events.length - 1].at = o.refundRequestedAt
    orders.push(o)
  }

  return orders.sort((a, b) => b.createdAt - a.createdAt)
}

/** 演示用户 + 历史订单（t = 第一次打开的时间） */
export function buildDemoHistory(goods, t) {
  const userRng = mulberry32(SEED + 3)
  const users = buildUsers(userRng, makeRandStr(userRng), t)
  const orderRng = mulberry32(SEED + 4)
  const orders = buildOrders(users, goods, orderRng, makeRandStr(orderRng), t)
  return { users, orders }
}

/** 全部初始数据 */
export function buildInitialData(t) {
  const { categories, goods, banners } = buildCatalog(t - 200 * DAY)
  const cards = buildCards(goods, t)
  const { users, orders } = buildDemoHistory(goods, t)
  return { settings: { ...DEFAULT_SETTINGS }, categories, goods, banners, cards, users, orders }
}
