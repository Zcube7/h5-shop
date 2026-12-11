// 初始演示数据：分类、商品、Banner、卡密、店铺设置。
// 用固定种子生成，只在第一次打开或重置时写进存储，之后都以存储里的为准（后台可以改）。
// 演示用户、员工和历史订单在 demo.js。
// 商品是游戏陪玩 / 代练服务（客服派单给打手），另有少量点卡（卡密）、代充（人工发货）、攻略资料（固定内容）。
// 编号从 g201、c11 开始，和加陪玩之前的旧目录（g001–g120、c1–c8）错开，旧订单里的商品快照不会对错号。
import { DEFAULT_VIP_THRESHOLDS } from '../constants/vip.js'
import { ALNUM, DAY, DIGITS, LOWER, makeRandStr } from './util.js'

export function mulberry32(seed) {
  let a = seed >>> 0
  return function () {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export const SEED = 20261211

/** 订单类型和打手分成比例（%），管理员在「设置」里能改 */
export const DEFAULT_ORDER_TYPES = [
  { id: 't1', name: '类型1', ratio: 80 },
  { id: 't2', name: '类型2', ratio: 20 },
]

export const DEFAULT_SETTINGS = {
  shopName: '小店',
  contact: '客服微信 xd-kefu（每天 10:00–02:00）',
  notice: '演示商城：商品、价格、打手和订单都是随机生成的，付款不会真实扣款。',
  payTimeoutMin: 15,
  refundEnabled: true,
  refundDays: 7,
  lowStock: 5,
  vipThresholds: DEFAULT_VIP_THRESHOLDS,
  orderTypes: DEFAULT_ORDER_TYPES,
}

// ---------- 下单信息 ----------
// visible：booster = 打手可见；serving = 接单后可见（账号密码）；staff = 仅客服
const F = {
  server: { label: '游戏区服', required: true, visible: 'booster' },
  nick: { label: '游戏昵称', required: true, visible: 'booster' },
  rank: { label: '当前段位', required: false, visible: 'booster' },
  rankReq: { label: '当前段位', required: true, visible: 'booster' },
  want: { label: '想学的内容', required: false, visible: 'booster' },
  account: { label: '游戏账号', required: true, visible: 'serving' },
  password: { label: '游戏密码', required: true, visible: 'serving' },
  contact: { label: 'QQ / 微信', required: true, visible: 'staff' },
  uid: { label: '游戏 UID', required: true, visible: 'staff' },
}

/**
 * 服务种类。unit = 计价单位；type = 默认订单类型（陪玩、教学是类型1，代练、代打是类型2）；
 * minutes = 每个单位大概要多久（生成演示订单用）
 */
export const SERVICE_KINDS = {
  fun: { tag: '娱乐开黑', unit: '小时', type: 't1', form: [F.server, F.nick, F.contact], min: 1, limit: 10, minutes: 60, tip: '派单后一般 10 分钟内开黑' },
  carry: { tag: '技术上分', unit: '小时', type: 't1', form: [F.server, F.nick, F.rank, F.contact], min: 1, limit: 10, minutes: 60, tip: '高分段技术陪玩，带你上分' },
  match: { tag: '按局计费', unit: '局', type: 't1', form: [F.server, F.nick, F.rank, F.contact], min: 1, limit: 20, minutes: 25, tip: '双排 / 组队，按局计费' },
  teach: { tag: '一对一教学', unit: '小时', type: 't1', form: [F.server, F.nick, F.want, F.contact], min: 1, limit: 5, minutes: 60, tip: '语音一对一教学，附复盘笔记' },
  boost: { tag: '代练', unit: '星', type: 't2', form: [F.server, F.rankReq, F.account, F.password, F.contact], min: 3, limit: 50, minutes: 25, tip: '代练期间请不要登录账号' },
  job: { tag: '代打代肝', unit: '单', type: 't2', form: [F.server, F.account, F.password, F.contact], min: 1, limit: 5, minutes: 180, tip: '完成后打手截图报单' },
}

// 8 个游戏分类。services：[种类, 名称, 单价(分)]
export const GAME_DEFS = [
  {
    id: 'c11', name: '王者荣耀', hue: 18, mark: '王',
    services: [['fun', '娱乐陪玩', 2800], ['carry', '技术上分陪玩', 5800], ['boost', '排位代练', 1000], ['teach', '英雄教学', 6800], ['match', '巅峰赛双排', 1800]],
  },
  {
    id: 'c12', name: '和平精英', hue: 95, mark: '和',
    services: [['fun', '娱乐陪玩', 2600], ['carry', '吃鸡技术陪玩', 4800], ['boost', '段位代练', 800], ['teach', '刚枪教学', 5800], ['job', '赛季手册代肝', 6800]],
  },
  {
    id: 'c13', name: '英雄联盟', hue: 210, mark: '英',
    services: [['fun', '娱乐陪玩', 3000], ['match', '双排上分', 2500], ['boost', '段位代练', 1500], ['teach', '对线教学', 7800], ['job', '定级赛代打', 19800]],
  },
  {
    id: 'c14', name: '原神', hue: 190, mark: '原',
    services: [['fun', '陪玩聊天', 2500], ['job', '深渊满星代打', 3800], ['job', '日常代肝一周', 4500], ['teach', '配队养成规划', 5800]],
  },
  {
    id: 'c15', name: '三角洲行动', hue: 140, mark: '三',
    services: [['fun', '跑刀陪玩', 3200], ['match', '烽火地带护航', 2800], ['job', '哈夫币代肝', 8800], ['teach', '新手教学', 5800]],
  },
  {
    id: 'c16', name: '永劫无间', hue: 0, mark: '永',
    services: [['fun', '娱乐陪玩', 3000], ['boost', '天人上分代练', 1800], ['teach', '振刀教学', 6800]],
  },
  {
    id: 'c17', name: '金铲铲之战', hue: 45, mark: '金',
    services: [['match', '双人陪玩', 1500], ['boost', '上分代练', 1200], ['teach', '阵容教学', 4800]],
  },
  {
    id: 'c18', name: '无畏契约', hue: 330, mark: '无',
    services: [['fun', '娱乐陪玩', 3200], ['carry', '技术陪玩', 5500], ['boost', '段位代练', 1600], ['teach', '枪法教学', 7200]],
  },
]

// 非服务商品：点卡（卡密）、代充（人工发货 + 下单信息）、攻略资料（固定内容）
const CARD_CAT = { id: 'c19', name: '点卡 · 代充', hue: 265, mark: '充' }
const GUIDE_CAT = { id: 'c20', name: '攻略资料', hue: 160, mark: '攻' }
const CARD_GOODS = [
  ['Steam 钱包码 · 50 元', 4900],
  ['Steam 钱包码 · 100 元', 9700],
  ['王者荣耀点券 · 600', 5900],
  ['原神创世结晶 · 680', 6300],
]
const TOPUP_GOODS = [
  ['原神 · 创世结晶代充 6480', 59800],
  ['和平精英 · 点券代充 1200', 11500],
]
const GUIDE_GOODS = [
  ['王者荣耀 · 出装铭文手册', 990],
  ['原神 · 深渊配队攻略', 1290],
  ['金铲铲 · 版本阵容速查', 690],
]
const LOW_STOCK_TITLE = 'Steam 钱包码 · 100 元' // 演示「库存告急」

const SERVICE_NOTICE = [
  '付款后客服派单，打手接单后开始服务；完成后打手报单，客服核对通过订单才算完成。',
  '派单前、服务中都可以申请退款；完成后如有问题，也可以在订单详情申请售后。',
  '本页面为演示数据，不会真实扣款。',
]

function describeService(game, name, kind) {
  const secret = kind.form.some((f) => f.visible === 'serving')
  return [
    `「${game.name} · ${name}」由本店认证打手提供，按${kind.unit}计费。`,
    '下单后客服会为你安排擅长这款游戏的打手，打手接单后开始服务；完成后打手报单、客服核对，订单才算完成。',
    secret
      ? '需要提供游戏账号和密码：只有接单的打手在服务期间能看到，订单结束后系统自动清除。服务期间请不要登录账号。'
      : '服务时打手会加你好友或进你的房间，请留意游戏里的消息。',
    '本商品为演示数据，页面中的价格、销量、打手均为随机生成。',
  ]
}

// 注意：rng() 的调用顺序决定了每件商品的价格、图片高度、颜色和销量，改动会让商品数据整体变样
function buildGoods(rng, t) {
  const aux = makeRandStr(mulberry32(SEED + 1)) // 固定内容里的链接用另一路随机数，不影响上面的顺序
  const goods = []
  let n = 200
  const base = (cat, title, sub, tag, price, extra) => {
    n += 1
    const w = 300
    const h = Math.round(w * (1 + rng() * 0.55)) // 宽高比 1 ~ 1.55，瀑布流才有错落
    const hue = (cat.hue + Math.floor(rng() * 30) - 15 + 360) % 360
    const originPrice = rng() < 0.4 ? Math.round((price * (1.2 + rng() * 0.4)) / 100) * 100 - 10 : 0
    return {
      id: `g${n}`,
      categoryId: cat.id,
      title,
      subtitle: sub,
      tags: [tag],
      price,
      originPrice: originPrice > price ? originPrice : 0,
      limit: 5,
      sort: 0,
      status: 'on',
      deleted: false,
      sales: Math.floor(rng() ** 2 * 3000),
      image: { ph: { hue, title: title.split(' · ').pop(), sub: cat.name, mark: cat.mark }, w, h },
      images: [40, -40].map((d, i) => ({
        ph: { hue: (hue + d + 360) % 360, title, sub: i === 0 ? sub : cat.name, mark: cat.mark },
        w: 600,
        h: 600,
      })),
      createdAt: t,
      updatedAt: t,
      ...extra,
    }
  }

  for (const game of GAME_DEFS) {
    for (const [kindKey, name, price] of game.services) {
      const kind = SERVICE_KINDS[kindKey]
      goods.push(
        base(game, `${game.name} · ${name}`, kind.tip, kind.tag, price, {
          limit: kind.limit,
          description: describeService(game, name, kind),
          notice: SERVICE_NOTICE,
          deliver: {
            mode: 'service',
            unit: kind.unit,
            min: kind.min,
            orderType: kind.type,
            form: kind.form.map((f) => ({ ...f })),
            fields: [],
            content: [],
            tip: kind.tip,
          },
        }),
      )
    }
  }
  for (const [title, price] of CARD_GOODS) {
    goods.push(
      base(CARD_CAT, title, '24 小时自动发卡', '自动发卡', price, {
        description: [`「${title}」付款成功后系统立即发卡，复制兑换码到对应平台兑换。`, '本商品为演示数据，兑换码为随机生成。'],
        notice: ['付款成功后系统自动发卡，可在「我的 - 订单」里查看兑换码。', '兑换码未使用可以申请退款，商家审核通过后原路退回。', '本页面为演示数据，不会真实扣款。'],
        deliver: { mode: 'card', fields: ['兑换码'], content: [], tip: '' },
      }),
    )
  }
  for (const [title, price] of TOPUP_GOODS) {
    goods.push(
      base(CARD_CAT, title, '官方渠道人工代充', '人工代充', price, {
        limit: 3,
        description: [`「${title}」由客服人工代充，一般 30 分钟内到账。`, '下单时填写游戏 UID 和区服，充值完成后订单里会显示充值凭证。', '本商品为演示数据。'],
        notice: ['付款后客服人工代充，一般 30 分钟内完成。', '充值前可以随时申请退款。', '本页面为演示数据，不会真实扣款。'],
        deliver: { mode: 'manual', fields: ['充值单号', '到账截图'], content: [], tip: '付款后 30 分钟内人工代充', form: [{ ...F.uid }, { ...F.server, visible: 'staff' }] },
      }),
    )
  }
  for (const [title, price] of GUIDE_GOODS) {
    goods.push(
      base(GUIDE_CAT, title, '高清 PDF · 持续更新', '可下载', price, {
        limit: 1, // 固定内容人人拿同一份，买多件没有意义
        description: [`「${title}」整理自高分段玩家的实战经验，付款后立即可下载。`, '本商品为演示数据。'],
        notice: ['付款成功后自动发货，可在「我的 - 订单」里查看下载链接。', '本页面为演示数据，不会真实扣款。'],
        deliver: {
          mode: 'fixed',
          fields: [],
          content: [
            { label: '下载链接', value: `https://pan.example.com/s/${aux(10, LOWER)}` },
            { label: '提取码', value: aux(4, LOWER) },
          ],
          tip: '',
        },
      }),
    )
  }
  return goods
}

// 首页推荐顺序：所有商品打乱（固定种子，所以每次一样），服务商品整体排前面，再换算成排序值（越大越靠前）
function shuffled(list, rng) {
  const arr = list.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function buildBanners(goods) {
  const funId = goods.find((g) => g.title === '王者荣耀 · 娱乐陪玩')?.id
  const defs = [
    { title: '王者荣耀 · 上分季', sub: '技术陪玩 / 排位代练 认证打手', hue: 18, link: { type: 'category', id: 'c11' } },
    { title: '新人开黑 ¥28 起', sub: '娱乐陪玩 · 10 分钟内派单', hue: 330, link: funId ? { type: 'goods', id: funId } : { type: 'none', id: '' } },
    { title: '三角洲行动 · 烽火护航', sub: '跑刀 / 护航 / 哈夫币代肝', hue: 140, link: { type: 'category', id: 'c15' } },
    { title: '原神 · 深渊满星代打', sub: '代肝日常 · 配队养成规划', hue: 190, link: { type: 'category', id: 'c14' } },
  ]
  return defs.map((d, i) => ({
    id: `b${i + 1}`,
    title: d.title,
    image: { ph: { hue: d.hue, title: d.title, sub: d.sub, layout: 'banner' }, w: 750, h: 320 },
    link: d.link,
    visible: true,
  }))
}

/** 分类、商品、Banner（t = 商品的创建时间） */
export function buildCatalog(t = 0) {
  const rng = mulberry32(SEED)
  const goods = buildGoods(rng, t)
  shuffled(goods, rng)
    .sort((a, b) => Number(b.deliver.mode === 'service') - Number(a.deliver.mode === 'service'))
    .forEach((g, i) => {
      g.sort = goods.length - i
    })
  return {
    categories: [...GAME_DEFS, CARD_CAT, GUIDE_CAT].map(({ id, name, hue }) => ({ id, name, hue, visible: true })),
    goods,
    banners: buildBanners(goods),
  }
}

/** 按字段名生成像样的测试卡密（后台「生成测试卡密」也用它） */
export function fakeCardValues(fields, randStr) {
  return fields.map((label) => {
    if (/账号|邮箱/.test(label)) return `u${randStr(8, DIGITS)}@mail.example.com`
    if (/密码/.test(label)) return randStr(10, ALNUM)
    if (/域名/.test(label)) return `${randStr(6, LOWER)}.example.com`
    if (/单号/.test(label)) return `CZ${randStr(12, DIGITS)}`
    return [4, 4, 4, 4].map((len) => randStr(len)).join('-')
  })
}

/** 卡密商品的初始库存。t = 当前时间，卡密记为 3 天前导入 */
export function buildCards(goods, t) {
  const rng = mulberry32(SEED + 2)
  const randStr = makeRandStr(rng)
  const cards = []
  for (const g of goods) {
    if (g.deliver.mode !== 'card') continue
    const count = g.title === LOW_STOCK_TITLE ? 3 : 8 + Math.floor(rng() * 25)
    for (let i = 0; i < count; i++) {
      cards.push({
        id: `k${randStr(10, ALNUM)}`,
        goodsId: g.id,
        values: fakeCardValues(g.deliver.fields, randStr),
        status: 'unused',
        orderId: '',
        createdAt: t - 3 * DAY + i * 1000,
        soldAt: null,
      })
    }
  }
  return cards
}
