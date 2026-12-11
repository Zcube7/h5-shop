// 测试夹具：加陪玩服务之前的商品目录（8 个分类 × 15 件，卡密 / 固定内容 / 人工发货），原样冻结。
// 现有测试按这里的商品编号写（g017、g023、g046、g112……），换了新目录也不用改。
// 初始演示数据：分类、商品、Banner、卡密、店铺设置。
// 用固定种子生成，只在第一次打开或重置时写进存储，之后都以存储里的为准（后台可以改）。
// 演示用户和历史订单在 demo.js。
import { DEFAULT_VIP_THRESHOLDS } from '../../src/constants/vip.js'
import { ALNUM, DAY, DIGITS, LOWER, makeRandStr } from '../../src/mock/util.js'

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

export const SEED = 20261120

export const DEFAULT_SETTINGS = {
  shopName: '小店',
  contact: '邮箱 service@example.com（工作日 10:00–18:00）',
  notice: '演示商城：商品、价格和订单都是随机生成的，付款不会真实扣款。',
  payTimeoutMin: 15,
  refundEnabled: true,
  refundDays: 7,
  lowStock: 5,
  vipThresholds: DEFAULT_VIP_THRESHOLDS,
}

// 8 个分类 × 15 件 = 120 件。[名称, 基础价(分)] × [规格, 价格倍数]
// kind：code = 兑换码卡密，account = 账号卡密，link = 固定的下载链接
const CATEGORY_DEFS = [
  {
    id: 'c1', name: '会员订阅', hue: 350, kind: 'code',
    bases: [['视频会员', 1500], ['音乐会员', 1200], ['网盘会员', 1000], ['阅读会员', 900], ['有声书会员', 1100]],
    specs: [['月卡', 1], ['季卡', 2.8], ['年卡', 10]],
    slogans: ['全端通用', '到账秒开通', '可叠加续期'],
  },
  {
    id: 'c2', name: '游戏点卡', hue: 265, kind: 'code',
    bases: [['通用点卡', 100], ['手游充值卡', 100], ['端游月卡', 100]],
    specs: [['30元', 29], ['50元', 48], ['100元', 96], ['200元', 192], ['500元', 478]],
    slogans: ['官方渠道', '9.6 折', '24 小时自动发卡'],
  },
  {
    id: 'c3', name: '软件激活', hue: 210, kind: 'code',
    bases: [['图片编辑器', 3900], ['视频剪辑工具', 5900], ['PDF 工具箱', 2900], ['思维导图', 3500], ['笔记软件', 2500]],
    specs: [['个人版', 1], ['专业版', 2.2], ['终身版', 4.5]],
    slogans: ['正版授权', '一机一码', '免费升级'],
  },
  {
    id: 'c4', name: '在线课程', hue: 160, kind: 'link',
    bases: [['Python 入门', 4900], ['Excel 函数实战', 3900], ['PS 零基础', 4500], ['摄影构图课', 5900], ['英语口语课', 6900]],
    specs: [['体验课', 0.2], ['完整课', 1], ['进阶训练营', 2.5]],
    slogans: ['随时随地学', '永久回看', '配套练习'],
  },
  {
    id: 'c5', name: '模板素材', hue: 28, kind: 'link',
    bases: [['工作汇报 PPT', 1900], ['简历模板', 990], ['海报模板', 1500], ['Logo 素材', 2900], ['图标包', 1200]],
    specs: [['单套', 1], ['合集', 3], ['年度会员', 8]],
    slogans: ['可商用', '源文件可编辑', '每周上新'],
  },
  {
    id: 'c6', name: '电子书', hue: 45, kind: 'link',
    bases: [['经典小说', 600], ['历史读物', 800], ['心理学', 900], ['理财入门', 700], ['编程实战', 1500]],
    specs: [['精选 10 本', 1], ['精选 30 本', 2.5], ['全集', 6]],
    slogans: ['多格式', '支持 Kindle', '高清排版'],
  },
  {
    id: 'c7', name: '字体素材', hue: 190, kind: 'link',
    bases: [['手写字体', 2900], ['书法字体', 3900], ['圆体', 2500], ['宋体变体', 2200], ['英文字体', 1900]],
    specs: [['单款', 1], ['10 款合集', 5], ['商用授权', 12]],
    slogans: ['TTF/OTF', '中英文全字库', '设计师精选'],
  },
  {
    id: 'c8', name: '账号服务', hue: 120, kind: 'account',
    bases: [['邮箱托管', 990], ['云笔记空间', 690], ['网站域名', 2900], ['图床空间', 590], ['博客主机', 1990]],
    specs: [['1 个月', 1], ['6 个月', 5], ['12 个月', 9]],
    slogans: ['即开即用', '稳定可靠', '7×24 客服'],
  },
]

// 演示用的几件特殊商品
export const MANUAL_GOODS = ['g112', 'g113', 'g114'] // 网站域名：人工注册后发货
const SOLD_OUT = ['g017', 'g038'] // 卡密卖完
const LOW_STOCK = { g023: 3, g110: 2 } // 库存告急

// 价格取整到 x.90 元的样子
const roundPrice = (cents) => Math.max(90, Math.round(cents / 100) * 100 - 10)

function deliverFor(cat, id, randStr) {
  if (MANUAL_GOODS.includes(id)) {
    return { mode: 'manual', fields: ['域名', '管理账号', '初始密码'], content: [], tip: '付款后 2 小时内人工注册并发货' }
  }
  if (cat.kind === 'link') {
    return {
      mode: 'fixed',
      fields: [],
      content: [
        { label: '下载链接', value: `https://pan.example.com/s/${randStr(10, LOWER)}` },
        { label: '提取码', value: randStr(4, LOWER) },
      ],
      tip: '',
    }
  }
  if (cat.kind === 'account') return { mode: 'card', fields: ['账号', '初始密码'], content: [], tip: '' }
  return { mode: 'card', fields: ['兑换码'], content: [], tip: '' }
}

const DELIVER_DESC = {
  code: '兑换码，复制后到对应平台兑换',
  account: '账号与初始密码，登录后请及时修改',
  link: '下载链接 + 提取码',
}

function describe(title, categoryName, cat, deliver) {
  const manual = deliver.mode === 'manual'
  return [
    manual
      ? `「${title}」属于${categoryName}类虚拟商品，付款后由商家人工处理，一般 2 小时内发货。`
      : `「${title}」属于${categoryName}类虚拟商品，付款成功后系统立即自动交付，无需等待。`,
    `交付方式：${manual ? '域名 + 管理账号 + 初始密码' : DELIVER_DESC[cat.kind]}。`,
    '本商品为演示数据，页面中的价格、销量、兑换码均为随机生成。',
  ]
}

function noticeFor(deliver) {
  return deliver.mode === 'manual'
    ? [
        '付款成功后商家人工发货，一般 2 小时内完成，发货后可在「我的 - 订单」里查看。',
        '发货前可以随时申请退款；发货后如有问题，也可以在订单详情申请退款。',
        '本页面为演示数据，不会真实扣款。',
      ]
    : [
        '付款成功后系统自动发货，可在「我的 - 订单」里查看交付内容。',
        '发货后如有问题，可在订单详情申请退款，商家审核通过后原路退回。',
        '本页面为演示数据，不会真实扣款。',
      ]
}

// 注意：rng() 的调用顺序决定了每件商品的价格、图片高度、颜色和销量，改动会让商品数据整体变样
function buildGoods(rng, t) {
  const aux = makeRandStr(mulberry32(SEED + 1)) // 固定内容里的链接用另一路随机数，不影响上面的顺序
  const goods = []
  let n = 0
  for (const cat of CATEGORY_DEFS) {
    for (const [baseName, basePrice] of cat.bases) {
      for (const [spec, mult] of cat.specs) {
        n += 1
        const id = `g${String(n).padStart(3, '0')}`
        const title = `${baseName} · ${spec}`
        const price = roundPrice(basePrice * mult)
        const originPrice = roundPrice(price * (1.2 + rng() * 0.5))
        const w = 300
        const h = Math.round(w * (1 + rng() * 0.55)) // 宽高比 1 ~ 1.55，瀑布流才有错落
        const slogan = cat.slogans[Math.floor(rng() * cat.slogans.length)]
        const hue = (cat.hue + Math.floor(rng() * 30) - 15 + 360) % 360
        const sales = Math.floor(rng() ** 2 * 30000)
        const deliver = deliverFor(cat, id, aux)
        const manual = deliver.mode === 'manual'
        goods.push({
          id,
          categoryId: cat.id,
          title,
          subtitle: slogan,
          tags: [slogan],
          price,
          originPrice,
          limit: deliver.mode === 'fixed' ? 1 : 5, // 固定内容人人拿同一份，买多件没有意义
          sort: 0,
          status: 'on',
          deleted: false,
          sales,
          image: { ph: { hue, title, sub: slogan, mark: cat.name[0] }, w, h },
          images: [40, -40].map((d, i) => ({
            ph: {
              hue: (hue + d + 360) % 360,
              title,
              sub: i === 0 ? (manual ? '付款后人工发货' : '付款后自动发货') : slogan,
              mark: title[0],
            },
            w: 600,
            h: 600,
          })),
          description: describe(title, cat.name, cat, deliver),
          notice: noticeFor(deliver),
          deliver,
          createdAt: t,
          updatedAt: t,
        })
      }
    }
  }
  return goods
}

// 首页推荐顺序：所有商品打乱（固定种子，所以每次一样），再换算成排序值（越大越靠前）
function shuffled(list, rng) {
  const arr = list.slice()
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    ;[arr[i], arr[j]] = [arr[j], arr[i]]
  }
  return arr
}

function buildBanners() {
  const defs = [
    { title: '会员年卡 限时 8 折', sub: '视频 / 音乐 / 网盘 一站开通', hue: 350, link: { type: 'goods', id: 'g003' } },
    { title: '游戏点卡 9.6 折', sub: '24 小时自动发卡', hue: 265, link: { type: 'category', id: 'c2' } },
    { title: '新课上架', sub: 'Python / Excel / PS 零基础', hue: 160, link: { type: 'category', id: 'c4' } },
    { title: '设计素材合集', sub: '模板 · 字体 · 图标 可商用', hue: 28, link: { type: 'category', id: 'c5' } },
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
  shuffled(goods, rng).forEach((g, i) => {
    g.sort = goods.length - i
  })
  return {
    categories: CATEGORY_DEFS.map(({ id, name, hue }) => ({ id, name, hue, visible: true })),
    goods,
    banners: buildBanners(),
  }
}

/** 按字段名生成像样的测试卡密（后台「生成测试卡密」也用它） */
export function fakeCardValues(fields, randStr) {
  return fields.map((label) => {
    if (/账号|邮箱/.test(label)) return `u${randStr(8, DIGITS)}@mail.example.com`
    if (/密码/.test(label)) return randStr(10, ALNUM)
    if (/域名/.test(label)) return `${randStr(6, LOWER)}.example.com`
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
    const count = g.id in LOW_STOCK ? LOW_STOCK[g.id] : SOLD_OUT.includes(g.id) ? 0 : 8 + Math.floor(rng() * 25)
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
