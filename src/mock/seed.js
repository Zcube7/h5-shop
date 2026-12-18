// 首次打开或重置时生成三角洲行动的服务目录，员工在 demo.js 中初始化。
// 新商品用独立编号，避免历史订单里的商品快照指向另一件商品。
import { ERR } from '../api/errors.js'
import { SHOP_CATEGORIES } from '../constants/catalog.js'
import { DEFAULT_WELCOME_CHANNEL_LINES } from '../constants/kookWelcomeLines.js'
import { BOOSTER_RANKS } from '../constants/staff.js'
import { buildPosters } from './posters.js'
import { DEFAULT_VIP_THRESHOLDS, normalizeVipTags } from '../constants/vip.js'
import { ALNUM, DAY, DIGITS, fail, LOWER, makeRandStr } from './util.js'
import { realFormField } from '../utils/serviceForm.js'

export { DEFAULT_WELCOME_CHANNEL_LINES, realFormField }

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

export const DEFAULT_WELCOME_CONTENT = [
  '(emj)8d196200(emj)[3076809726117191/3MQegCBtau00k00k]  **KOOK 260217 玩神电竞陪玩店** (emj)8d196200(emj)[3076809726117191/3MQegCBtau00k00k] ',
  ' ',
  '(emj)08818d03(emj)[3076809726117191/ZDaFXwlzFz00n00n]  **下单请点击** (emj)08818d03(emj)[3076809726117191/ZDaFXwlzFz00n00n]  [24h客服接待](https://kook.vip/dp991X)',
  ' ',
  '(emj)5f52828d(emj)[3076809726117191/BTYCEm1KMD00k00k]  **游戏价目表** (emj)5f52828d(emj)[3076809726117191/BTYCEm1KMD00k00k]  [游戏价目表](https://kook.vip/9Myt6z)',
  ' ',
  '**客服**                                   **在线时间**',
  '(emj)8d96b3b7(emj)[3076809726117191/Obqje7HeNp00k00k] 饼子/豆子/呆呆子         (emj)e2fbd1bd(emj)[3076809726117191/0B31kVrmAF00k00k] 24H客服接待喵~',
  '(emj)8d96b3b7(emj)[3076809726117191/Obqje7HeNp00k00k] 团子/丸子                     (emj)e2fbd1bd(emj)[3076809726117191/0B31kVrmAF00k00k] 随时刷新出没，可留言/售后喵~',
  '',
  '是小玩发送的该消息喵~有需要可以点击上方客服接待或者扫码添加客服企业微信进行点单喵~',
].join('\n')

export const DEFAULT_WELCOME_IMAGE = 'https://img.kookapp.cn/assets/2026-10/09/H2bZiZamGx0u00mo.png'

export const DEFAULT_VIP_CARD_CONTENT = [
  '🎉 尊贵的 **{name}** 老板，恭喜您在 **{shop}** 晋升为 **{level}**！',
  '',
  '您的专属 KOOK 头衔 **{role}** 已为您自动佩戴 ✨',
  '当前等级权益：{perk}',
  '',
  '感谢您的支持与厚爱，祝您游戏愉快、把把得吃喵~',
].join('\n')

export const DEFAULT_BOOSTER_CARD_CONTENT = [
  '🏆 恭喜 **{name}** 在 **{shop}** 晋升为 **{rank}** 打手！',
  '',
  '晋升记录：{oldRank} → **{rank}**',
  '您的 KOOK 身份组 **{role}** 已同步更新，继续加油，祝单量多多喵~',
].join('\n')

export const EMPTY_VIP_ROLE_IDS = Object.freeze({ 0: '', 1: '', 2: '', 3: '', 4: '', 5: '', 6: '' })
export const EMPTY_BOOSTER_ROLE_IDS = Object.freeze(Object.fromEntries(BOOSTER_RANKS.map((r) => [r, ''])))

export const DEFAULT_SETTINGS = {
  shopName: '玩神电竞',
  contact: '客服微信 xd-kefu（每天 10:00–02:00）',
  notice: '本店使用演示数据，陪玩服务由客服在平台外收款。请勿填写真实账号或密码。',
  payTimeoutMin: 15,
  shopOpen: true, // 关闭后买家打不开商城、不能注册和下单，后台照常使用（客服可代客下单）
  refundEnabled: true,
  refundDays: 7,
  lowStock: 5,
  vipThresholds: DEFAULT_VIP_THRESHOLDS,
  orderTypes: DEFAULT_ORDER_TYPES,
  kook: {
    enabled: false, csChannelId: '', csChannelName: '', boosterChannelId: '', boosterChannelName: '', mentionAll: true, guildId: '', // guildId：「KOOK 成员」页读取的服务器
    reportAdminDailyEnabled: false, reportAdminWeeklyEnabled: false,
    reportDailyEnabled: false, reportWeeklyEnabled: false, reportQueryEnabled: false,
    welcomeEnabled: false, welcomeGuildId: '', welcomeContent: DEFAULT_WELCOME_CONTENT, welcomeImage: DEFAULT_WELCOME_IMAGE,
    // 欢迎频道：私信之外，再在这个频道发同样的欢迎卡片并 @ 新人。只在开启欢迎私信时生效。
    welcomeChannelEnabled: false, welcomeChannelId: '', welcomeChannelName: '',
    // 频道随机欢迎语：每句一行，{user} 是 @ 新人的位置。默认预置 188 句精选欢迎语，清空时频道卡片第一行只 @ 新人。私信不用。
    welcomeChannelLines: [...DEFAULT_WELCOME_CHANNEL_LINES],
    roleSyncEnabled: false,
    roleGuildId: '',
    vipRoleIds: { ...EMPTY_VIP_ROLE_IDS },
    boosterRoleIds: { ...EMPTY_BOOSTER_ROLE_IDS },
    csRoleId: '',
    extraStaffRoleIds: [],
    vipCardEnabled: true,
    vipCardContent: DEFAULT_VIP_CARD_CONTENT,
    vipCardImage: '',
    boosterCardEnabled: true,
    boosterCardContent: DEFAULT_BOOSTER_CARD_CONTENT,
    boosterCardImage: '',
  },
}

/** 旧店铺没有 kook 字段或新增子字段，按默认值深层补齐。 */
export const kookSettings = (settings) => {
  const raw = settings?.kook || {}
  return {
    ...DEFAULT_SETTINGS.kook,
    ...raw,
    vipRoleIds: { ...EMPTY_VIP_ROLE_IDS, ...(raw.vipRoleIds || {}) },
    boosterRoleIds: { ...EMPTY_BOOSTER_ROLE_IDS, ...(raw.boosterRoleIds || {}) },
    extraStaffRoleIds: Array.isArray(raw.extraStaffRoleIds) ? [...raw.extraStaffRoleIds] : [],
    welcomeChannelLines: Array.isArray(raw.welcomeChannelLines) ? [...raw.welcomeChannelLines] : [...DEFAULT_WELCOME_CHANNEL_LINES],
  }
}

/** 旧店铺没有 vipTags 字段，按名册已有标签与默认配置补齐。 */
export const vipTagsOf = (settings, customers = []) => normalizeVipTags(settings?.vipTags, customers)

// ---------- 下单信息 ----------
// visible：booster = 打手可见；serving = 仅服务中可见（账号密码）；staff = 仅客服
const F = {
  server: { label: '游戏区服', required: true, visible: 'booster' },
  nick: { label: '游戏昵称', required: true, visible: 'booster' },
  rank: { label: '当前段位', required: false, visible: 'booster' },
  rankReq: { label: '当前段位', required: true, visible: 'booster' },
  want: { label: '想学的内容', required: false, visible: 'booster' },
  account: { label: '游戏账号', required: true, visible: 'serving' },
  password: { label: '游戏密码', required: true, visible: 'serving' },
  contact: { label: 'QQ / 微信', required: true, visible: 'staff' },
}

// 同种服务共用计价、下单字段和分成类型。minutes 只用于模拟历史订单的服务时长。
export const SERVICE_KINDS = {
  fun: { tag: '休闲开黑', unit: '小时', type: 't1', form: [F.server, F.nick, F.contact], min: 1, limit: 10, minutes: 60 },
  team: { tag: '组队陪玩', unit: '小时', type: 't1', form: [F.server, F.nick, F.rank, F.contact], min: 1, limit: 10, minutes: 60 },
  match: { tag: '按局组队', unit: '局', type: 't1', form: [F.server, F.nick, F.rank, F.contact], min: 1, limit: 20, minutes: 25 },
  teach: { tag: '一对一教学', unit: '小时', type: 't1', form: [F.server, F.nick, F.want, F.contact], min: 1, limit: 5, minutes: 60 },
  boost: { tag: '按局代练', unit: '局', type: 't2', form: [F.server, F.rankReq, F.account, F.password, F.contact], min: 3, limit: 20, minutes: 25 },
}

// [商品编号, 服务种类, 服务名, 单价（分）, 服务提示]。调换顺序不会改变商品编号。
export const SERVICES = {
  'df-peak': [
    ['g1007', 'team', '组队陪玩', 5800, '提前约好参赛时间和区服'],
    ['g1008', 'teach', '赛后复盘', 7800, '回顾比赛过程，梳理改进建议'],
    ['g1009', 'boost', '按局代练', 1500, '按实际完成的局数报单'],
  ],
  'df-blast': [
    ['g1101', 'fun', '组队陪玩', 3200, '语音组队，开局前确认区服'],
    ['g1102', 'match', '按局陪玩', 2200, '按局数预约队友'],
    ['g1103', 'teach', '对局复盘', 5800, '一起回顾对局和小队协作'],
  ],
  'df-trio': [
    ['g1104', 'team', '组队陪玩', 3600, '开局前确认队伍人数和时间'],
    ['g1105', 'match', '按局陪玩', 2400, '按局组队，提前沟通需求'],
    ['g1106', 'teach', '配合教学', 5800, '熟悉三人组队沟通与分工'],
  ],
  'df-war': [
    ['g1010', 'fun', '组队陪玩', 3200, '语音开黑，按小时计费'],
    ['g1011', 'match', '按局陪玩', 1800, '按局组队，自选对局数量'],
    ['g1012', 'teach', '新手教学', 4800, '熟悉模式规则和小队分工'],
  ],
}

export const SERVICE_NOTICE = [
  '请确认玩法和区服，提交订单后由客服安排打手。你可以在订单详情查看服务进度。',
  '按所选时长或局数提供服务，不保证胜率、段位或物资收益。',
  '演示订单不会真实扣款。请使用演示资料，不要填写真实账号、密码或联系方式。',
]

/** 只用于正式目录初始化和商品保存，演示目录与旧版迁移仍使用原模板。 */
export function normalizeRealGoods(g) {
  if (g.deliver?.mode !== 'service') fail(ERR.BAD_REQUEST, '本店只支持陪玩服务')
  g.offlineService = true
  g.deliver.form = (g.deliver.form || []).filter(realFormField)
  g.notice = (g.notice || []).filter((line) => line !== SERVICE_NOTICE[2])
  g.description = (g.description || []).filter((line) => !line.startsWith('请使用演示账号。'))
  return g
}

// 全面战场的现售服务和旧版时间线模板。新版演示订单最终从当前目录选商品及价位。
export function buildDemoServices(t) {
  const rng = mulberry32(SEED)
  return SHOP_CATEGORIES.flatMap((cat, i) =>
    (SERVICES[cat.id] || []).map(([id, kindKey, name, price, tip], j) => {
      const kind = SERVICE_KINDS[kindKey]
      const title = `${cat.label} · ${name}`
      const hue = (cat.hue + Math.floor(rng() * 24) - 12 + 360) % 360
      const h = Math.round(300 * (1 + rng() * 0.4))
      return {
        id,
        categoryId: cat.id,
        title,
        subtitle: tip,
        tags: [kind.tag],
        price,
        originPrice: 0,
        limit: kind.limit,
        // 首页依次展示各玩法的第一项，再依次展示第二项。
        sort: 100 - j * SHOP_CATEGORIES.length - i,
        status: 'on',
        deleted: false,
        sales: Math.max(1, Math.floor(rng() ** 2 * 3000)),
        image: { ph: { hue, title: name, sub: cat.name, mark: cat.mark }, w: 300, h },
        images: [tip, `按${kind.unit}计费`].map((sub, index) => ({
          ph: { hue: (hue + (index + 1) * 12) % 360, title, sub, mark: cat.mark },
          w: 600,
          h: 600,
        })),
        description: [
          `三角洲行动 · ${cat.name}，${name}按${kind.unit}计费。`,
          kindKey === 'boost'
            ? '请使用演示账号。只有接单的打手能在服务期间查看账号和密码，订单结束后自动清除。'
            : '打手接单后会在游戏里联系你，请留意好友申请和组队邀请。',
        ],
        notice: [...SERVICE_NOTICE],
        deliver: {
          mode: 'service',
          unit: kind.unit,
          min: kind.min,
          orderType: kind.type,
          form: kind.form.map((f) => ({ ...f })),
          fields: [],
          content: [],
          tip,
        },
        createdAt: t,
        updatedAt: t,
      }
    }),
  )
}

const posterSubtitles = {
  'df-secret': '机密价目表 · 趣味单 · 特色套餐',
  'df-top': '绝密价目表 · 趣味单 · 特色套餐',
  'df-peak': '陪玩等级 · 单陪与双陪 · 下单须知',
  'df-blast': '陪玩价格 · 排位价格 · 下单须知',
  'df-trio': '3×3 安全箱 · 阶段任务 · 命运契约',
}

function buildBanners() {
  return SHOP_CATEGORIES.map((cat, i) => {
    const sub = posterSubtitles[cat.id] ?? SERVICES[cat.id].map(([, , name]) => name).join(' · ')
    return {
      id: cat.bannerId || `b${i + 1}`,
      title: cat.name,
      image: { ph: { hue: cat.hue, title: cat.name, sub, layout: 'banner' }, w: 750, h: 320 },
      link: { type: 'category', id: cat.id },
      visible: true,
    }
  })
}

/** 分类、商品、Banner（t = 商品的创建时间） */
export function buildCatalog(t = 0) {
  const services = buildDemoServices(t)
  const rng = mulberry32(SEED + 1)
  return {
    categories: SHOP_CATEGORIES.map((cat) => ({ ...cat, visible: true })),
    goods: SHOP_CATEGORIES.flatMap((cat, i) =>
      buildPosters(cat.id, i, t, rng) ?? services.filter((g) => g.categoryId === cat.id),
    ),
    banners: buildBanners(),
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
    const count = 8 + Math.floor(rng() * 25)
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
