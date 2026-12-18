// 管理后台接口（路径都以 /admin 开头）。除了登录，都要带登录时拿到的 token，否则返回 401；角色不对返回 403。
// 登录和员工管理在 staff.js，派单 / 报单这些在 work.js。
import { ERR } from '../api/errors.js'
import { ORDER_STATUS, SERVICE_UNITS, STATUS_META } from '../constants/order.js'
import { BOOSTER_RANKS } from '../constants/staff.js'
import { DEFAULT_VIP_TAGS, normalizeHexColor, VIP_NAMES } from '../constants/vip.js'
import { formatPrice, formatTime, maskPhone } from '../utils/format.js'
import { matchesSettingsBase, needsSettingsBase } from '../utils/settingsPatch.js'
import { matchKookProfile } from '../utils/kookProfile.js'
import { profilesByBuyer } from './identity.js'
import { CURRENT_USER_ID } from './demo.js'
import { assignedBoosterIds } from './dispatch.js'
import { familyList, lockedFamily } from './vipFamily.js'
import { publicImage, resolveImage } from './placeholder.js'
import { fakeCardValues, kookSettings, normalizeRealGoods, realFormField, vipTagsOf } from './seed.js'
import { bySort } from './shop.js'
import { activityOf, boosterSplit, cardStatsByGoods, dashboardSummary, EMPTY_SUMMARY, isIncomeOrder, rosterOverview, splitAmount, summarizeByUser, userSpendDetail, usersOverview, vipLevelOf, vipProgress } from './stats.js'
import { ALNUM, fail, inRange, nextId, paginate, textLen, toCsv, toInt, trimStr } from './util.js'
import { staffOrderView, viewContext } from './views.js'

const STAFF = ['admin', 'cs']

// 管理员和客服都能用的接口；没写在这里的默认只有管理员能用
export const ADMIN_ROUTE_ROLES = {
  'GET /admin/goods/config': STAFF,
  'GET /admin/goods/list': STAFF,
  'GET /admin/goods/detail': STAFF,
  'POST /admin/goods/save': STAFF,
  'POST /admin/goods/sort': STAFF,
  'POST /admin/goods/status': STAFF,
  'GET /admin/orders/list': STAFF,
  'GET /admin/orders/counts': STAFF,
  'GET /admin/orders/filter-options': STAFF,
  'GET /admin/orders/detail': STAFF,
  'GET /admin/orders/export': STAFF,
  'POST /admin/orders/cancel': STAFF,
  'POST /admin/orders/deliver': STAFF,
  'POST /admin/orders/review': STAFF,
  'POST /admin/orders/aftersale': STAFF,
  'POST /admin/orders/remark': STAFF,
  'GET /admin/users/detail': STAFF,
  'GET /admin/families': STAFF,
  'POST /admin/users/remark': STAFF,
}

const EMPTY_STATS = Object.freeze({ unused: 0, locked: 0, sold: 0, void: 0 })
const CARD_SEPARATORS = { '----': '----', tab: '\t', comma: ',', space: ' ' }
const MAX_DATA_URL = 2_000_000 // 单张上传图片（压缩后的 data URL）最多约 2MB 字符

const ids = (v) => (Array.isArray(v) ? v.map(String) : [])

// 生日筛选：this 本月、next 下月、01～12 指定月。按北京时间判断月份，12 月的下月是 1 月。
const BEIJING = 8 * 3_600_000
export function birthdayMonth(value, now) {
  if (!value) return ''
  if (/^(0[1-9]|1[0-2])$/.test(value)) return value
  const current = new Date(now + BEIJING).getUTCMonth() + 1
  if (value === 'this') return String(current).padStart(2, '0')
  if (value === 'next') return String((current % 12) + 1).padStart(2, '0')
  return ''
}
const csvFile = (name, header, rows) => ({ filename: name, text: toCsv(header, rows), count: rows.length })
const yuan = (cents) => formatPrice(cents)

// ---------- 输入校验 ----------
function readImage(img, what) {
  if (!img || typeof img !== 'object') fail(ERR.BAD_REQUEST, `请上传${what}`)
  const w = toInt(img.w)
  const h = toInt(img.h)
  if (!inRange(w, 1, 16384) || !inRange(h, 1, 16384)) fail(ERR.BAD_REQUEST, `${what}缺少宽高`)
  if (img.ph && typeof img.ph === 'object') {
    const hue = toInt(img.ph.hue)
    if (!inRange(hue, 0, 359)) fail(ERR.BAD_REQUEST, '占位图颜色不对')
    const ph = { hue, title: trimStr(img.ph.title).slice(0, 30), sub: trimStr(img.ph.sub).slice(0, 30) }
    if (img.ph.mark) ph.mark = Array.from(trimStr(img.ph.mark)).slice(0, 1).join('')
    if (img.ph.layout === 'banner') ph.layout = 'banner'
    return { ph, w, h }
  }
  const url = String(img.url || '')
  const bundled = /^\.\/products\/df-(secret|top|peak|blast|trio)\/\d{2}(-thumb)?\.(webp|png)$/.test(url)
  if (!bundled && !/^(data:image\/|https?:\/\/|\/)/.test(url)) fail(ERR.BAD_REQUEST, `${what}地址不对`)
  if (url.length > MAX_DATA_URL) fail(ERR.BAD_REQUEST, `${what}太大了，请换一张小一点的图`)
  return { url, w, h }
}

function readLines(v, what, maxItems, maxLen) {
  const list = (Array.isArray(v) ? v : String(v ?? '').split('\n')).map(trimStr).filter(Boolean)
  if (list.length > maxItems) fail(ERR.BAD_REQUEST, `${what}最多 ${maxItems} 条`)
  if (list.some((s) => textLen(s) > maxLen)) fail(ERR.BAD_REQUEST, `${what}每条最多 ${maxLen} 个字`)
  return list
}

const FORM_VISIBLE = ['booster', 'serving', 'staff']

/** 下单信息的字段定义：[{ label, required, visible }]，最多 6 个 */
function readFormDefs(v) {
  const list = (Array.isArray(v) ? v : [])
    .map((f) => ({ label: trimStr(f?.label), required: !!f?.required, visible: FORM_VISIBLE.includes(f?.visible) ? f.visible : 'booster' }))
    .filter((f) => f.label)
  if (list.length > 6) fail(ERR.BAD_REQUEST, '下单信息最多 6 项')
  if (list.some((f) => textLen(f.label) > 10)) fail(ERR.BAD_REQUEST, '下单信息的名称最多 10 个字')
  if (new Set(list.map((f) => f.label)).size < list.length) fail(ERR.BAD_REQUEST, '下单信息的名称不能重复')
  return list
}

function readDeliver(dv, settings) {
  const mode = dv?.mode
  if (!['card', 'fixed', 'manual', 'service'].includes(mode)) fail(ERR.BAD_REQUEST, '请选择交付方式')
  if (mode === 'service') {
    const unit = trimStr(dv.unit)
    if (!SERVICE_UNITS.includes(unit)) fail(ERR.BAD_REQUEST, '请选择计价单位')
    const min = dv.min === undefined || dv.min === '' ? 1 : toInt(dv.min)
    if (!inRange(min, 1, 99)) fail(ERR.BAD_REQUEST, '最少购买数量需在 1 ~ 99 之间')
    if (!settings.orderTypes.some((t) => t.id === dv.orderType)) fail(ERR.BAD_REQUEST, '请选择订单类型')
    const tip = trimStr(dv.tip)
    if (textLen(tip) > 30) fail(ERR.BAD_REQUEST, '服务说明最多 30 个字')
    return { mode, unit, min, orderType: dv.orderType, form: readFormDefs(dv.form), fields: [], content: [], tip }
  }
  const fields = (Array.isArray(dv.fields) ? dv.fields : []).map(trimStr).filter(Boolean)
  const content = (Array.isArray(dv.content) ? dv.content : [])
    .map((f) => ({ label: trimStr(f?.label), value: trimStr(f?.value) }))
    .filter((f) => f.label || f.value)
  const tip = trimStr(dv.tip)
  if (fields.some((f) => textLen(f) > 8)) fail(ERR.BAD_REQUEST, '字段名最多 8 个字')
  if (mode === 'card') {
    if (!fields.length) fail(ERR.BAD_REQUEST, '请填写卡密的字段名，比如「兑换码」或「账号、密码」')
    if (fields.length > 3) fail(ERR.BAD_REQUEST, '卡密最多 3 个字段')
    return { mode, fields, content: [], tip: '' }
  }
  if (mode === 'fixed') {
    if (!content.length) fail(ERR.BAD_REQUEST, '请填写交付内容')
    if (content.length > 5) fail(ERR.BAD_REQUEST, '交付内容最多 5 项')
    for (const f of content) {
      if (!f.label || !f.value) fail(ERR.BAD_REQUEST, '交付内容的名称和内容都要填写')
      if (textLen(f.label) > 8) fail(ERR.BAD_REQUEST, '交付内容的名称最多 8 个字')
      if (textLen(f.value) > 500) fail(ERR.BAD_REQUEST, '交付内容最多 500 个字')
    }
    return { mode, fields: [], content, tip: '' }
  }
  if (fields.length > 3) fail(ERR.BAD_REQUEST, '最多 3 个字段')
  if (textLen(tip) > 30) fail(ERR.BAD_REQUEST, '发货说明最多 30 个字')
  const form = readFormDefs(dv.form)
  return form.length ? { mode, fields, content: [], tip, form } : { mode, fields, content: [], tip }
}

function checkInteger(value, max, what) {
  if (!inRange(value, 0, max)) fail(ERR.BAD_REQUEST, max === Number.MAX_SAFE_INTEGER ? `${what}需为非负整数` : `${what}需为 0 到 ${max} 之间的整数`)
  return value
}

function readVipType(type, allowInherit = false) {
  if (allowInherit && type === '') return ''
  if (!['fun', 'standard', 'other'].includes(type)) fail(ERR.BAD_REQUEST, '请选择有效的会员优惠类型')
  return type
}

function readOptions(options) {
  if (!Array.isArray(options) || options.length > 100) fail(ERR.BAD_REQUEST, '请提交价位列表，最多 100 档')
  const optionIds = new Set()
  const names = new Set()
  return Array.from(options, (o, i) => {
    const prefix = `第 ${i + 1} 档`
    if (typeof o?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(o.id) || optionIds.has(o.id)) {
      fail(ERR.BAD_REQUEST, `${prefix}编号无效或重复`)
    }
    optionIds.add(o.id)
    const { id, group = '', label, price, limit = 0, dailyLimit = 0, weeklyLimit = 0, minVip = 0, vipType = '' } = o
    if (typeof group !== 'string' || textLen(group.trim()) > 30) fail(ERR.BAD_REQUEST, `${prefix}分组最多 30 个字`)
    if (typeof label !== 'string' || !label.trim() || textLen(label.trim()) > 60) fail(ERR.BAD_REQUEST, `${prefix}名称需填写 1 到 60 个字`)
    const key = JSON.stringify([group.trim(), label.trim()])
    if (names.has(key)) fail(ERR.BAD_REQUEST, `${prefix}名称与同组其他价位重复`)
    names.add(key)
    if (!inRange(price, 1, 9999999)) fail(ERR.BAD_REQUEST, `${prefix}售价需在 0.01 到 99999.99 元之间，最多两位小数`)
    return {
      id, group: group.trim(), label: label.trim(), price,
      limit: checkInteger(limit, Number.MAX_SAFE_INTEGER, `${prefix}每人限购`),
      dailyLimit: checkInteger(dailyLimit, Number.MAX_SAFE_INTEGER, `${prefix}每日限购`),
      weeklyLimit: checkInteger(weeklyLimit, Number.MAX_SAFE_INTEGER, `${prefix}每周限购`),
      minVip: checkInteger(minVip, VIP_NAMES.length - 1, `${prefix}会员等级`),
      vipType: readVipType(vipType, true),
    }
  })
}

function readSort(sort) {
  if (!inRange(sort, -99999, 99999)) fail(ERR.BAD_REQUEST, '排序值需为 -99999 到 99999 之间的整数')
  return sort
}

function readGoodsInput(d, categories, settings, existing) {
  const title = trimStr(d.title)
  if (!title) fail(ERR.BAD_REQUEST, '请填写商品标题')
  if (textLen(title) > 30) fail(ERR.BAD_REQUEST, '标题最多 30 个字')
  const subtitle = trimStr(d.subtitle)
  if (textLen(subtitle) > 20) fail(ERR.BAD_REQUEST, '副标题最多 20 个字')
  if (!categories.some((c) => c.id === d.categoryId)) fail(ERR.BAD_REQUEST, '请选择分类')
  const tags = (Array.isArray(d.tags) ? d.tags : []).map(trimStr).filter(Boolean)
  if (tags.length > 3) fail(ERR.BAD_REQUEST, '标签最多 3 个')
  if (tags.some((s) => textLen(s) > 10)) fail(ERR.BAD_REQUEST, '每个标签最多 10 个字')
  const {
    poster = existing?.poster ?? false,
    minVip = existing?.minVip ?? 0,
    userLimit = existing?.userLimit ?? 0,
    vipDiscount = existing?.vipDiscount ?? true,
    vipType = existing?.vipType ?? 'other',
  } = d
  if (typeof poster !== 'boolean' || typeof vipDiscount !== 'boolean') fail(ERR.BAD_REQUEST, '海报或会员折扣开关不正确')
  const options = readOptions(d.options === undefined ? existing?.options ?? [] : d.options)
  const price = options.length ? null : d.price
  if (!options.length && !(poster && price === null) && !inRange(price, 1, 9999999)) fail(ERR.BAD_REQUEST, '售价需在 0.01 ~ 99999.99 元之间')
  const originPrice = options.length ? 0 : d.originPrice ?? 0
  if (!inRange(originPrice, 0, 9999999)) fail(ERR.BAD_REQUEST, '划线价不对')
  if (originPrice && (!price || originPrice <= price)) fail(ERR.BAD_REQUEST, '划线价要高于售价；不需要可以留空')
  const limit = d.limit
  if (!inRange(limit, 1, 99)) fail(ERR.BAD_REQUEST, '每单限购需在 1 ~ 99 之间')
  const deliver = readDeliver(d.deliver, settings)
  if (deliver.mode !== 'service' && (poster || options.length)) fail(ERR.BAD_REQUEST, '只有真人服务支持海报或多价位')
  if (deliver.mode === 'service' && deliver.min > limit) fail(ERR.BAD_REQUEST, '最少购买数量不能超过每单限购')
  const sort = readSort(d.sort === undefined ? 0 : d.sort)
  const images = Array.isArray(d.images) ? d.images : []
  if (images.length > 6) fail(ERR.BAD_REQUEST, '详情图最多 6 张')
  return {
    title,
    subtitle,
    categoryId: d.categoryId,
    tags,
    poster,
    price,
    originPrice,
    options,
    minVip: checkInteger(minVip, VIP_NAMES.length - 1, '商品会员等级'),
    userLimit: checkInteger(userLimit, Number.MAX_SAFE_INTEGER, '商品每人限购'),
    vipDiscount,
    vipType: readVipType(vipType),
    limit,
    sort,
    status: d.status === 'off' ? 'off' : 'on',
    image: readImage(d.image, '封面图'),
    images: images.map((img) => readImage(img, '详情图')),
    description: readLines(d.description, '商品说明', 10, 300),
    notice: readLines(d.notice, '购买须知', 10, 100),
    deliver,
  }
}

/** 订单类型：[{ id, name, ratio }]，至少一个；新加的没有 id，这里按顺序补 t1、t2…… */
function readOrderTypes(v) {
  const list = Array.isArray(v) ? v : []
  if (!list.length) fail(ERR.BAD_REQUEST, '至少要有一个订单类型')
  if (list.length > 10) fail(ERR.BAD_REQUEST, '订单类型最多 10 个')
  const out = []
  for (const x of list) {
    const name = trimStr(x?.name)
    if (!name) fail(ERR.BAD_REQUEST, '请填写订单类型的名称')
    if (textLen(name) > 8) fail(ERR.BAD_REQUEST, '订单类型的名称最多 8 个字')
    const ratio = toInt(x?.ratio)
    if (!inRange(ratio, 0, 100)) fail(ERR.BAD_REQUEST, '分成比例需在 0 ~ 100 之间')
    out.push({ id: /^t\d+$/.test(x?.id) ? x.id : '', name, ratio })
  }
  if (new Set(out.map((t) => t.name)).size < out.length) fail(ERR.BAD_REQUEST, '订单类型的名称不能重复')
  for (const t of out) if (!t.id) t.id = nextId(out.filter((x) => x.id), 't')
  if (new Set(out.map((t) => t.id)).size < out.length) fail(ERR.BAD_REQUEST, '订单类型重复了')
  return out
}

function readVipTags(raw) {
  if (!Array.isArray(raw) || raw.length !== DEFAULT_VIP_TAGS.length) {
    fail(ERR.BAD_REQUEST, `请填写 ${DEFAULT_VIP_TAGS.length} 档 VIP 对应 Tag`)
  }
  return raw.map((item, i) => {
    const label = VIP_NAMES[i + 1]
    if (!item || typeof item !== 'object' || Array.isArray(item)) fail(ERR.BAD_REQUEST, `${label} 的对应 Tag 格式错误`)
    const roleId = trimStr(item.roleId ?? '')
    if (roleId && !/^[1-9]\d{0,19}$/.test(roleId)) fail(ERR.BAD_REQUEST, `${label} 的 KOOK 角色 ID 应为 1 ~ 20 位正整数`)
    const name = trimStr(item.name ?? '')
    if (textLen(name) > 40) fail(ERR.BAD_REQUEST, `${label} 的对应 Tag 名称最多 40 个字`)
    const color = normalizeHexColor(item.color ?? '')
    if (color === null) fail(ERR.BAD_REQUEST, `${label} 的词条颜色需为有效的十六进制色值（如 #409eff）`)
    const rawEnd = normalizeHexColor(item.colorEnd ?? '')
    if (rawEnd === null) fail(ERR.BAD_REQUEST, `${label} 的渐变尾色需为有效的十六进制色值`)
    const colorEnd = color && rawEnd && rawEnd !== color ? rawEnd : ''
    return { roleId, name, color, colorEnd }
  })
}

// 「设置 → VIP 门槛」的 Tag 和「KOOK 机器人 → 身份同步」读写同一份 VIP 角色对应（kook.vipRoleIds）。
function settingsView(ctx, s) {
  const kook = kookSettings(s)
  return {
    ...s,
    shopOpen: s.shopOpen !== false,
    vipTags: vipTagsOf(s, ctx.load('customers')).map((t, i) => ({ ...t, roleId: kook.vipRoleIds[i + 1] || '' })),
    vipTagsSaved: Array.isArray(s.vipTags) && s.vipTags.length > 0,
    kook,
    storageChars: ctx.db.usage(),
  }
}

function readSettings(patch, current, now) {
  const s = { ...current }
  if ('shopName' in patch) {
    s.shopName = trimStr(patch.shopName)
    if (!s.shopName) fail(ERR.BAD_REQUEST, '请填写店铺名称')
    if (textLen(s.shopName) > 12) fail(ERR.BAD_REQUEST, '店铺名称最多 12 个字')
  }
  if ('contact' in patch) {
    s.contact = trimStr(patch.contact)
    if (textLen(s.contact) > 50) fail(ERR.BAD_REQUEST, '客服联系方式最多 50 个字')
  }
  if ('notice' in patch) {
    s.notice = trimStr(patch.notice)
    if (textLen(s.notice) > 100) fail(ERR.BAD_REQUEST, '首页公告最多 100 个字')
  }
  if ('payTimeoutMin' in patch) {
    s.payTimeoutMin = toInt(patch.payTimeoutMin)
    if (!inRange(s.payTimeoutMin, 5, 120)) fail(ERR.BAD_REQUEST, '付款时限需在 5 ~ 120 分钟之间')
  }
  if ('shopOpen' in patch) s.shopOpen = patch.shopOpen !== false
  if ('refundEnabled' in patch) s.refundEnabled = !!patch.refundEnabled
  if ('refundDays' in patch) {
    s.refundDays = toInt(patch.refundDays)
    if (!inRange(s.refundDays, 1, 90)) fail(ERR.BAD_REQUEST, '退款期限需在 1 ~ 90 天之间')
  }
  if ('lowStock' in patch) {
    s.lowStock = toInt(patch.lowStock)
    if (!inRange(s.lowStock, 0, 999)) fail(ERR.BAD_REQUEST, '库存告急阈值需在 0 ~ 999 之间')
  }
  if ('orderTypes' in patch) s.orderTypes = readOrderTypes(patch.orderTypes)
  if ('vipThresholds' in patch) {
    const v = Array.isArray(patch.vipThresholds) ? [...patch.vipThresholds] : []
    if (v.length !== VIP_NAMES.length - 1 || !v.every((n) => inRange(n, 1, 99999999))) fail(ERR.BAD_REQUEST, `请填写 ${VIP_NAMES.length - 1} 档 VIP 门槛（0.01 ~ 999999.99 元）`)
    if (v.some((n, i) => i && n <= v[i - 1])) fail(ERR.BAD_REQUEST, 'VIP 门槛要一档比一档高')
    s.vipThresholds = v
  }
  if ('vipTags' in patch) {
    // VIP1～6 对应的 KOOK 角色只存在 kook.vipRoleIds 一处（身份同步按它授衔），vipTags 只存名称和颜色。
    const tags = readVipTags(patch.vipTags)
    s.vipTags = tags.map(({ roleId, ...t }) => t)
    // 新页面只提交外观。兼容显式携带角色 ID 的 Tag，未提供的档位保持不变。
    const vipRoleIds = {}
    tags.forEach((t, i) => {
      if (Object.hasOwn(patch.vipTags[i], 'roleId')) vipRoleIds[i + 1] = t.roleId
    })
    if (Object.keys(vipRoleIds).length) {
      if (patch.kook?.vipRoleIds) fail(ERR.BAD_REQUEST, '请只提交一份 VIP 角色对应')
      s.kook = readKook({ vipRoleIds }, kookSettings(s), now)
    }
  }
  if ('kook' in patch) s.kook = readKook(patch.kook, kookSettings(s), now)
  return s
}

function readRoleId(raw, label = 'KOOK 角色 ID') {
  const v = trimStr(raw)
  if (!v) return ''
  if (!/^[1-9]\d{0,14}$/.test(v) || !Number.isSafeInteger(Number(v))) {
    fail(ERR.BAD_REQUEST, `${label}应为 1 ~ 15 位正整数（不能填 0 @全体成员）`)
  }
  return v
}

// 频道随机欢迎语：一行一句，空行和重复的句子去掉。
function readWelcomeLines(value) {
  if (!Array.isArray(value)) fail(ERR.BAD_REQUEST, '频道欢迎语格式错误')
  const lines = []
  for (const raw of value) {
    if (typeof raw !== 'string') fail(ERR.BAD_REQUEST, '频道欢迎语格式错误')
    const line = raw.replace(/\s+/g, ' ').trim()
    if (!line || lines.includes(line)) continue
    if (textLen(line) > 100) fail(ERR.BAD_REQUEST, '每句频道欢迎语最多 100 个字')
    lines.push(line)
  }
  if (lines.length > 300) fail(ERR.BAD_REQUEST, '频道欢迎语最多 300 句')
  return lines
}

// 频道编号只保存数字。开启时至少要有一个频道，机器人令牌另存在服务端，不经过设置接口。
function readKook(patch, current, now) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) fail(ERR.BAD_REQUEST, 'KOOK 设置格式错误')
  const k = {
    ...current,
    vipRoleIds: { ...(current.vipRoleIds || {}) },
    boosterRoleIds: { ...(current.boosterRoleIds || {}) },
    extraStaffRoleIds: Array.isArray(current.extraStaffRoleIds) ? [...current.extraStaffRoleIds] : [],
  }
  for (const key of ['csChannelId', 'boosterChannelId', 'welcomeChannelId', 'guildId', 'welcomeGuildId', 'roleGuildId']) {
    if (!(key in patch)) continue
    const v = trimStr(patch[key])
    const isGuild = key === 'guildId' || key === 'welcomeGuildId' || key === 'roleGuildId'
    if (v && !/^\d{1,20}$/.test(v)) fail(ERR.BAD_REQUEST, isGuild ? '服务器 ID 应为 1 ~ 20 位数字' : '频道 ID 应为 1 ~ 20 位数字')
    k[key] = v
  }
  for (const [idKey, nameKey] of [['csChannelId', 'csChannelName'], ['boosterChannelId', 'boosterChannelName'], ['welcomeChannelId', 'welcomeChannelName']]) {
    if (nameKey in patch) {
      if (typeof patch[nameKey] !== 'string') fail(ERR.BAD_REQUEST, '频道名称格式错误')
      const name = trimStr(patch[nameKey])
      if (textLen(name) > 60) fail(ERR.BAD_REQUEST, '频道名称最多 60 个字')
      k[nameKey] = name
    } else if (idKey in patch && !k[idKey]) {
      k[nameKey] = ''
    }
  }
  if ('enabled' in patch) k.enabled = patch.enabled === true
  // 工作台消息编号只能由发布接口写入。更换打手频道后，旧频道不再有有效入口。
  if (k.boosterChannelId !== current.boosterChannelId) delete k.workbench
  if ('mentionAll' in patch) k.mentionAll = patch.mentionAll === true
  for (const field of ['reportDaily', 'reportWeekly', 'reportAdminDaily', 'reportAdminWeekly', 'reportQuery']) {
    const key = field + 'Enabled'
    if (!(key in patch)) continue
    if (typeof patch[key] !== 'boolean') fail(ERR.BAD_REQUEST, '战报开关需要布尔值')
    // 首次开启或重新开启只从下一个结算时点开始。时间由服务端记录。
    if (field !== 'reportQuery' && !k[key] && patch[key]) k[field + 'Since'] = now
    k[key] = patch[key]
  }
  if ('welcomeEnabled' in patch) k.welcomeEnabled = patch.welcomeEnabled === true
  if ('welcomeChannelEnabled' in patch) k.welcomeChannelEnabled = patch.welcomeChannelEnabled === true
  if ('welcomeChannelLines' in patch) k.welcomeChannelLines = readWelcomeLines(patch.welcomeChannelLines)
  if ('welcomeContent' in patch) {
    if (typeof patch.welcomeContent !== 'string') fail(ERR.BAD_REQUEST, '欢迎文案格式错误')
    const content = patch.welcomeContent.replace(/\r\n?/g, '\n').trimEnd()
    if (textLen(content) > 4000) fail(ERR.BAD_REQUEST, '欢迎文案最多 4000 个字')
    k.welcomeContent = content
  }
  if ('welcomeImage' in patch) {
    if (typeof patch.welcomeImage !== 'string') fail(ERR.BAD_REQUEST, '配图链接格式错误')
    const img = trimStr(patch.welcomeImage)
    if (img && !/^https:\/\/\S{1,490}$/.test(img)) fail(ERR.BAD_REQUEST, '配图链接需为 https:// 开头的有效地址')
    k.welcomeImage = img
  }
  if ('roleSyncEnabled' in patch) k.roleSyncEnabled = patch.roleSyncEnabled === true
  if ('vipRoleIds' in patch) {
    if (!patch.vipRoleIds || typeof patch.vipRoleIds !== 'object' || Array.isArray(patch.vipRoleIds)) {
      fail(ERR.BAD_REQUEST, 'VIP 角色映射格式错误')
    }
    const allowed = new Set(['0', '1', '2', '3', '4', '5', '6'])
    for (const key of Object.keys(patch.vipRoleIds)) {
      if (!allowed.has(String(key))) fail(ERR.BAD_REQUEST, '不支持的 VIP 等级编号')
      const lv = Number(key)
      k.vipRoleIds[lv] = readRoleId(patch.vipRoleIds[key], `${lv ? VIP_NAMES[lv] : '普通顾客'} 的 KOOK 角色 ID`)
    }
  }
  if ('boosterRoleIds' in patch) {
    if (!patch.boosterRoleIds || typeof patch.boosterRoleIds !== 'object' || Array.isArray(patch.boosterRoleIds)) {
      fail(ERR.BAD_REQUEST, '打手角色映射格式错误')
    }
    for (const key of Object.keys(patch.boosterRoleIds)) {
      if (!BOOSTER_RANKS.includes(key)) fail(ERR.BAD_REQUEST, '不支持的打手等级')
      k.boosterRoleIds[key] = readRoleId(patch.boosterRoleIds[key], `打手「${key}」的 KOOK 角色 ID`)
    }
  }
  if ('csRoleId' in patch) k.csRoleId = readRoleId(patch.csRoleId, '客服身份组的 KOOK 角色 ID')
  if ('extraStaffRoleIds' in patch) {
    if (!Array.isArray(patch.extraStaffRoleIds) || patch.extraStaffRoleIds.length > 10) {
      fail(ERR.BAD_REQUEST, '附加员工身份组最多可配置 10 个')
    }
    k.extraStaffRoleIds = [...new Set(patch.extraStaffRoleIds.map((id) => readRoleId(id, '附加员工身份组 ID')).filter(Boolean))]
  }
  if ('vipCardEnabled' in patch) k.vipCardEnabled = patch.vipCardEnabled === true
  if ('boosterCardEnabled' in patch) k.boosterCardEnabled = patch.boosterCardEnabled === true
  for (const [key, label] of [['vipCardContent', 'VIP 升级贺卡文案'], ['boosterCardContent', '打手升级贺卡文案']]) {
    if (!(key in patch)) continue
    if (typeof patch[key] !== 'string') fail(ERR.BAD_REQUEST, `${label}格式错误`)
    const content = patch[key].replace(/\r\n?/g, '\n').trimEnd()
    if (textLen(content) > 2000) fail(ERR.BAD_REQUEST, `${label}最多 2000 个字`)
    k[key] = content
  }
  for (const [key, label] of [['vipCardImage', 'VIP 升级贺卡配图'], ['boosterCardImage', '打手升级贺卡配图']]) {
    if (!(key in patch)) continue
    if (typeof patch[key] !== 'string') fail(ERR.BAD_REQUEST, `${label}链接格式错误`)
    const img = trimStr(patch[key])
    if (img && !/^https:\/\/\S{1,490}$/.test(img)) fail(ERR.BAD_REQUEST, `${label}链接需为 https:// 开头的有效地址`)
    k[key] = img
  }

  // 校验角色映射不重复、顾客角色与员工角色不混用
  const vipIds = Object.values(k.vipRoleIds).filter(Boolean)
  if (new Set(vipIds).size < vipIds.length) fail(ERR.BAD_REQUEST, '不同 VIP 等级不能配置同一个 KOOK 角色 ID')
  const boosterIds = Object.values(k.boosterRoleIds).filter(Boolean)
  if (new Set(boosterIds).size < boosterIds.length) fail(ERR.BAD_REQUEST, '不同打手等级不能配置同一个 KOOK 角色 ID')
  const vipSet = new Set(vipIds)
  const staffIds = [...boosterIds, k.csRoleId, ...k.extraStaffRoleIds].filter(Boolean)
  if (staffIds.some((id) => vipSet.has(id))) {
    fail(ERR.BAD_REQUEST, '顾客 VIP 角色与员工身份组不能共用同一个 KOOK 角色 ID')
  }

  if (k.enabled && !k.csChannelId && !k.boosterChannelId) fail(ERR.BAD_REQUEST, '开启 KOOK 通知前请至少填写一个频道 ID')
  if (k.welcomeEnabled && !k.welcomeGuildId) fail(ERR.BAD_REQUEST, '开启新人欢迎私信前请明确填写欢迎服务器 ID')
  if (k.welcomeEnabled && !String(k.welcomeContent || '').trim() && !String(k.welcomeImage || '').trim()) {
    fail(ERR.BAD_REQUEST, '开启新人欢迎私信前请填写欢迎文案或配图链接')
  }
  if (k.welcomeChannelEnabled && !k.welcomeChannelId) fail(ERR.BAD_REQUEST, '开启频道欢迎前请选择或填写欢迎频道 ID')
  if (k.roleSyncEnabled && !k.roleGuildId) fail(ERR.BAD_REQUEST, '开启身份与权限同步前请选择或填写目标 KOOK 服务器 ID')
  if (k.roleSyncEnabled && k.vipCardEnabled && !String(k.vipCardContent || '').trim() && !String(k.vipCardImage || '').trim()) {
    fail(ERR.BAD_REQUEST, '开启 VIP 升级贺卡前请填写贺卡文案或配图链接')
  }
  if (k.roleSyncEnabled && k.boosterCardEnabled && !String(k.boosterCardContent || '').trim() && !String(k.boosterCardImage || '').trim()) {
    fail(ERR.BAD_REQUEST, '开启打手升级贺卡前请填写贺卡文案或配图链接')
  }
  return k
}

// ---------- 卡密导入 ----------
/** 解析粘贴的卡密：一行一条；多字段按分隔符拆开。返回有效、重复、格式错误三类 */
export function parseCards(text, fieldCount, existingKeys, sep = 'auto') {
  const valid = []
  const duplicates = []
  const errors = []
  const seen = new Set(existingKeys)
  String(text ?? '')
    .split(/\r?\n/)
    .forEach((raw, i) => {
      const line = raw.trim()
      if (!line) return
      let parts = [line]
      if (fieldCount > 1) {
        const s =
          sep !== 'auto'
            ? CARD_SEPARATORS[sep]
            : line.includes('----')
              ? '----'
              : line.includes('\t')
                ? '\t'
                : line.includes(',')
                  ? ','
                  : ' '
        parts = (s === ' ' ? line.split(/\s+/) : line.split(s)).map((p) => p.trim())
      }
      if (parts.length !== fieldCount) {
        errors.push({ line: i + 1, text: line, reason: `应该有 ${fieldCount} 个字段，这行有 ${parts.length} 个` })
        return
      }
      if (parts.some((p) => !p)) {
        errors.push({ line: i + 1, text: line, reason: '有空字段' })
        return
      }
      if (parts.some((p) => textLen(p) > 200)) {
        errors.push({ line: i + 1, text: line, reason: '单个字段最多 200 个字' })
        return
      }
      const key = parts.join('\u0001')
      if (seen.has(key)) {
        duplicates.push({ line: i + 1, text: line })
        return
      }
      seen.add(key)
      valid.push(parts)
    })
  return { valid, duplicates, errors }
}

export function adminRoutes(ctx, svc) {
  const { now } = ctx

  // ---------- 通用查询 ----------
  const liveGoods = () => ctx.load('goods').filter((g) => !g.deleted)

  function findGoods(goods, id) {
    const g = goods.find((x) => x.id === id && !x.deleted)
    if (!g) fail(ERR.NOT_FOUND, '商品不存在')
    return g
  }

  function findOrder(orders, id) {
    const o = orders.find((x) => x.id === id)
    if (!o) fail(ERR.NOT_FOUND, '订单不存在')
    return o
  }

  function findUser(users, id) {
    const u = users.find((x) => x.id === id)
    if (!u) fail(ERR.NOT_FOUND, '用户不存在')
    return u
  }

  const categoryNames = () => new Map(ctx.load('categories').map((c) => [c.id, c.name]))

  function goodsRow(g, stats, catNames) {
    const s = stats.get(g.id) || EMPTY_STATS
    const options = g.options || []
    return {
      id: g.id,
      title: g.title,
      subtitle: g.subtitle,
      categoryId: g.categoryId,
      categoryName: catNames.get(g.categoryId) || '已删除的分类',
      price: g.price,
      optionCount: options.length,
      minPrice: options.length ? Math.min(...options.map((o) => o.price)) : g.price,
      poster: !!g.poster,
      originPrice: g.originPrice,
      sales: g.sales,
      sort: g.sort,
      status: g.status,
      image: publicImage(g.image),
      deliverMode: g.deliver.mode,
      unit: g.deliver.mode === 'service' ? g.deliver.unit : '',
      stock: g.deliver.mode === 'card' ? s.unused : null,
      locked: s.locked,
      updatedAt: g.updatedAt,
    }
  }

  function goodsDetail(g) {
    const stats = cardStatsByGoods(ctx.load('cards').filter((c) => c.goodsId === g.id)).get(g.id) || EMPTY_STATS
    return {
      options: [], minVip: 0, userLimit: 0, vipDiscount: true, vipType: 'other', poster: false, ...g,
      image: resolveImage(g.image), images: g.images.map(resolveImage), cardStats: { ...stats },
    }
  }

  function orderDetail(id, me) {
    return staffOrderView(findOrder(ctx.load('orders'), id), viewContext(ctx, me), true)
  }

  // 筛选：status、keyword（订单号 / 商品名）、buyer（买家 ID / 昵称）、userId、csId、boosterId、from / to（下单时间）
  function filterOrders(orders, users, d) {
    const nick = new Map(users.map((u) => [u.id, u.nickname.toLowerCase()]))
    const kw = trimStr(d.keyword).toLowerCase()
    const buyer = trimStr(d.buyer).toLowerCase()
    const matched = new Set()
    if (buyer) {
      for (const [userId, profile] of profilesByBuyer(ctx)) {
        if (matchKookProfile(profile, buyer)) matched.add(userId)
      }
    }
    const from = toInt(d.from) || 0
    const to = toInt(d.to) || Infinity
    return orders
      .filter(
        (o) =>
          (!d.status || d.status === 'all' || o.status === d.status) &&
          (!d.userId || o.userId === d.userId) &&
          (!d.csId || o.csId === d.csId) &&
          (!d.boosterId || assignedBoosterIds(o).includes(d.boosterId)) &&
          (!kw || o.id.includes(kw) || o.goods.title.toLowerCase().includes(kw)) &&
          (!buyer || o.userId.includes(buyer) || (nick.get(o.userId) || '').includes(buyer) || matched.has(o.userId)) &&
          o.createdAt >= from &&
          o.createdAt <= to,
      )
      .sort((a, b) => b.createdAt - a.createdAt)
  }

  // 仅管理员可以查看 KOOK 资料及内部备注。
  function rosterOf(userId) {
    return ctx.load('customers').find((x) => x.userId === userId) || null
  }

  // 用户行：资料 + 消费汇总 + VIP
  function userRows(d = {}) {
    const users = ctx.load('users')
    const roster = new Map(ctx.load('customers').map(c => [c.userId, c]))
    const profiles = ctx.kookProfiles?.()
    const sums = summarizeByUser(ctx.load('orders'))
    const { vipThresholds } = ctx.settings()
    const t = now()
    const kw = trimStr(d.keyword).toLowerCase()
    const vip = d.vip === '' || d.vip === undefined || d.vip === null ? null : toInt(d.vip)
    const joinedFrom = toInt(d.joinedFrom) || 0
    const joinedTo = toInt(d.joinedTo) || Infinity
    const month = birthdayMonth(d.birthday, t)
    const rows = users
      .map((u) => {
        const s = sums.get(u.id) || EMPTY_SUMMARY
        return {
          user: u,
          roster: roster.get(u.id) || null,
          kookProfile: profiles?.get(roster.get(u.id)?.kookId) || null,
          sum: s,
          vipLevel: vipLevelOf(s.spent, vipThresholds, u.vipFloor),
          spentLevel: vipLevelOf(s.spent, vipThresholds),
          activity: activityOf(s, t),
          avg: s.spendCount ? Math.round(s.spent / s.spendCount) : 0,
        }
      })
      .filter(
        (r) =>
          (!kw || [r.user.id, r.user.nickname, r.user.phone, r.roster?.kookId, r.roster?.kookName, r.roster?.kookTag, r.roster?.note]
            .some(v => String(v || '').toLowerCase().includes(kw)) || matchKookProfile(r.kookProfile, kw)) &&
          (d.kind !== 'vip' || r.vipLevel > 0) &&
          (d.kind !== 'regular' || !r.vipLevel) &&
          (d.kind !== 'registered' || !r.user.managed) &&
          (d.kind !== 'managed' || r.user.managed) &&
          (d.kind !== 'pending' || ((r.roster || r.user.managed) && !r.roster?.kookId)) &&
          (d.kind !== 'unlinked' || (!r.user.managed && !r.roster)) &&
          (vip === null || r.vipLevel === vip) &&
          (!d.active || r.activity === d.active) &&
          (!d.status || r.user.status === d.status) &&
          r.user.joinedAt >= joinedFrom &&
          r.user.joinedAt <= joinedTo &&
          (!month || (r.user.birthday || '').slice(0, 2) === month) &&
          (d.hasPhone !== 'yes' || trimStr(r.user.phone) !== '') &&
          (d.hasPhone !== 'no' || trimStr(r.user.phone) === ''),
      )
    const keyOf = {
      spent: (r) => r.sum.spent,
      orders: (r) => r.sum.spendCount,
      lastAt: (r) => r.sum.lastAt ?? -1,
      joinedAt: (r) => r.user.joinedAt,
    }
    const key = keyOf[d.orderBy] || keyOf.spent
    const dir = d.order === 'asc' ? 1 : -1
    rows.sort((a, b) => (key(a) - key(b)) * dir || a.user.id.localeCompare(b.user.id))
    return rows
  }

  // ---------- 路由 ----------
  return {
    // ===== 概览 =====
    'GET /admin/dashboard': ({ days }) =>
      dashboardSummary({
        orders: ctx.load('orders'),
        users: ctx.load('users'),
        goods: ctx.load('goods'),
        cards: ctx.load('cards'),
        settings: ctx.settings(),
        staff: ctx.load('staff'),
        kookProfiles: ctx.kookProfiles?.(),
        now: now(),
        days: toInt(days) === 30 ? 30 : 7,
      }),

    // ===== 商品 =====
    // 商品编辑只需要分类和订单类型，客服没有管理全局设置和分成的权限。
    'GET /admin/goods/config': (_d, { me }) => ({
      categories: ctx.load('categories').map(({ id, name, visible }) => ({ id, name, visible })),
      orderTypes: ctx.settings().orderTypes.map(({ id, name, ratio }) => me.role === 'admin' ? { id, name, ratio } : { id, name }),
    }),

    // status：on | off | soldout（卡密卖完）；mode：service | card | fixed | manual
    // orderBy：sort | price | sales | stock | updatedAt；order：asc | desc
    'GET /admin/goods/list': (d) => {
      const stats = cardStatsByGoods(ctx.load('cards'))
      const catNames = categoryNames()
      const kw = trimStr(d.keyword).toLowerCase()
      let rows = liveGoods()
        .filter(
          (g) =>
            (!kw || g.id.toLowerCase().includes(kw) || g.title.toLowerCase().includes(kw)) &&
            (!d.categoryId || g.categoryId === d.categoryId) &&
            (!d.mode || g.deliver.mode === d.mode),
        )
        .map((g) => goodsRow(g, stats, catNames))
      if (d.status === 'on' || d.status === 'off') rows = rows.filter((r) => r.status === d.status)
      if (d.status === 'soldout') rows = rows.filter((r) => r.stock === 0)
      const dir = d.order === 'asc' ? 1 : -1
      const key = { price: 'minPrice', sales: 'sales', stock: 'stock', updatedAt: 'updatedAt', sort: 'sort' }[d.orderBy]
      rows.sort(key ? (a, b) => ((a[key] ?? Infinity) - (b[key] ?? Infinity)) * dir || a.id.localeCompare(b.id) : bySort)
      return paginate(rows, d.page, d.size, 100)
    },

    'GET /admin/goods/detail': ({ id }) => goodsDetail(findGoods(ctx.load('goods'), id)),

    'POST /admin/goods/save': (d, { me }) => {
      if (ctx.real && d.deliver?.mode !== 'service') fail(ERR.BAD_REQUEST, '本店只支持陪玩服务')
      const goods = ctx.load('goods')
      const existing = d.id ? findGoods(goods, d.id) : null
      const settings = ctx.settings()
      const input = readGoodsInput(d, ctx.load('categories'), settings, existing)
      if (ctx.real) normalizeRealGoods(input)
      else input.offlineService = input.deliver.mode === 'service'
      if (me.role === 'cs' && input.deliver.mode === 'service' && input.deliver.orderType !== (existing?.deliver.orderType || settings.orderTypes[0].id)) {
        fail(ERR.FORBIDDEN, '仅管理员可更改订单类型')
      }
      // 还有可售 / 锁定的卡密时，不能改卡密字段的个数（旧卡密的格式就对不上了）
      if (existing?.deliver.mode === 'card' && input.deliver.mode === 'card' && existing.deliver.fields.length !== input.deliver.fields.length) {
        const busy = ctx.load('cards').some((c) => c.goodsId === existing.id && (c.status === 'unused' || c.status === 'locked'))
        if (busy) fail(ERR.STATE, '这件商品还有可售卡密，不能改卡密字段的个数；可以先在卡密库存里作废或删除')
      }
      const t = now()
      let g = existing
      if (g) Object.assign(g, input, { updatedAt: t })
      else {
        g = { id: nextId(goods, 'g', 3), ...input, sales: 0, deleted: false, createdAt: t, updatedAt: t }
        goods.push(g)
      }
      ctx.save('goods', goods)
      return goodsDetail(g)
    },

    'POST /admin/goods/sort': ({ id, sort }) => {
      const goods = ctx.load('goods')
      const g = findGoods(goods, id)
      g.sort = readSort(sort)
      g.updatedAt = now()
      ctx.save('goods', goods)
      return { id, sort: g.sort }
    },

    'POST /admin/goods/status': ({ ids: list, status }) => {
      if (status !== 'on' && status !== 'off') fail(ERR.BAD_REQUEST, '状态不对')
      const want = new Set(ids(list))
      const goods = ctx.load('goods')
      let count = 0
      for (const g of goods) {
        if (want.has(g.id) && !g.deleted && g.status !== status) {
          g.status = status
          g.updatedAt = now()
          count += 1
        }
      }
      ctx.save('goods', goods)
      return { count }
    },

    // 删除只是商城看不到了（软删除）；历史订单里的商品快照不受影响
    'POST /admin/goods/delete': ({ ids: list }) => {
      const want = new Set(ids(list))
      const goods = ctx.load('goods')
      let count = 0
      for (const g of goods) {
        if (want.has(g.id) && !g.deleted) {
          g.deleted = true
          g.status = 'off'
          g.updatedAt = now()
          count += 1
        }
      }
      ctx.save('goods', goods)
      return { count }
    },

    // ===== 卡密 =====
    'GET /admin/cards/list': ({ goodsId, status, keyword, page, size }) => {
      const g = findGoods(ctx.load('goods'), goodsId)
      const all = ctx.load('cards').filter((c) => c.goodsId === g.id)
      const stats = cardStatsByGoods(all).get(g.id) || EMPTY_STATS
      const kw = trimStr(keyword).toLowerCase()
      const rows = all
        .filter((c) => (!status || c.status === status) && (!kw || c.values.some((v) => v.toLowerCase().includes(kw)) || c.orderId.includes(kw)))
        .reverse() // 最近导入的在前
      return {
        goods: { id: g.id, title: g.title, deliverMode: g.deliver.mode, fields: g.deliver.fields, status: g.status },
        stats: { ...stats },
        ...paginate(rows, page, size, 100),
      }
    },

    'POST /admin/cards/preview': ({ goodsId, text, sep }) => {
      const g = findGoods(ctx.load('goods'), goodsId)
      if (g.deliver.mode !== 'card') fail(ERR.STATE, '这件商品不是卡密发货')
      const keys = ctx.load('cards').filter((c) => c.goodsId === g.id).map((c) => c.values.join('\u0001'))
      const r = parseCards(text, g.deliver.fields.length, keys, sep)
      return { validCount: r.valid.length, sample: r.valid.slice(0, 5), duplicates: r.duplicates.slice(0, 50), duplicateCount: r.duplicates.length, errors: r.errors.slice(0, 50), errorCount: r.errors.length }
    },

    'POST /admin/cards/import': ({ goodsId, text, sep }) => {
      const g = findGoods(ctx.load('goods'), goodsId)
      if (g.deliver.mode !== 'card') fail(ERR.STATE, '这件商品不是卡密发货')
      const cards = ctx.load('cards')
      const keys = cards.filter((c) => c.goodsId === g.id).map((c) => c.values.join('\u0001'))
      const r = parseCards(text, g.deliver.fields.length, keys, sep)
      if (!r.valid.length) fail(ERR.BAD_REQUEST, '没有可导入的卡密')
      if (r.valid.length > 2000) fail(ERR.BAD_REQUEST, '一次最多导入 2000 条')
      const t = now()
      for (const values of r.valid) {
        cards.push({ id: `k${ctx.randStr(10, ALNUM)}`, goodsId: g.id, values, status: 'unused', orderId: '', createdAt: t, soldAt: null })
      }
      ctx.save('cards', cards)
      return { added: r.valid.length, duplicateCount: r.duplicates.length, errorCount: r.errors.length }
    },

    // 假数据模式：一键生成测试卡密
    'POST /admin/cards/generate': ({ goodsId, count = 20 }) => {
      const g = findGoods(ctx.load('goods'), goodsId)
      if (g.deliver.mode !== 'card') fail(ERR.STATE, '这件商品不是卡密发货')
      const n = toInt(count)
      if (!inRange(n, 1, 200)) fail(ERR.BAD_REQUEST, '一次生成 1 ~ 200 条')
      const cards = ctx.load('cards')
      const t = now()
      for (let i = 0; i < n; i++) {
        cards.push({ id: `k${ctx.randStr(10, ALNUM)}`, goodsId: g.id, values: fakeCardValues(g.deliver.fields, ctx.randStr), status: 'unused', orderId: '', createdAt: t, soldAt: null })
      }
      ctx.save('cards', cards)
      return { added: n }
    },

    // 作废：只对可售的卡密生效
    'POST /admin/cards/void': ({ ids: list }) => {
      const want = new Set(ids(list))
      const cards = ctx.load('cards')
      let count = 0
      for (const c of cards) {
        if (want.has(c.id) && c.status === 'unused') {
          c.status = 'void'
          count += 1
        }
      }
      ctx.save('cards', cards)
      return { count }
    },

    // 删除：只能删可售和作废的；已售、锁定中的和订单绑着，不能删
    'POST /admin/cards/delete': ({ ids: list }) => {
      const want = new Set(ids(list))
      const cards = ctx.load('cards')
      const keep = cards.filter((c) => !(want.has(c.id) && (c.status === 'unused' || c.status === 'void')))
      ctx.save('cards', keep)
      return { count: cards.length - keep.length }
    },

    'GET /admin/cards/export': ({ goodsId, status = 'unused' }) => {
      const g = findGoods(ctx.load('goods'), goodsId)
      const rows = ctx
        .load('cards')
        .filter((c) => c.goodsId === g.id && (!status || c.status === status))
        .map((c) => [...c.values, { unused: '可售', locked: '锁定中', sold: '已售', void: '作废' }[c.status], c.orderId, formatTime(c.createdAt)])
      return csvFile(`卡密_${g.id}.csv`, [...g.deliver.fields, '状态', '订单号', '导入时间'], rows)
    },

    // ===== 分类 =====
    'GET /admin/categories': () => {
      const goods = liveGoods()
      return ctx.load('categories').map((c) => ({
        ...c,
        goodsCount: goods.filter((g) => g.categoryId === c.id).length,
        onSaleCount: goods.filter((g) => g.categoryId === c.id && g.status === 'on').length,
      }))
    },

    'POST /admin/categories/save': ({ id, name, visible = true }) => {
      const cats = ctx.load('categories')
      // 固定玩法只支持切换可见性，历史的自由分类目录仍按原规则处理。
      if (cats.some((c) => c.sectionId)) {
        const category = cats.find((c) => c.id === id)
        if (!category || (name !== undefined && name !== category.name)) fail(ERR.BAD_REQUEST, '三角洲玩法固定，只能调整显示状态')
        category.visible = !!visible
        ctx.save('categories', cats)
        return category
      }
      const n = trimStr(name)
      if (!n) fail(ERR.BAD_REQUEST, '请填写分类名称')
      if (textLen(n) > 8) fail(ERR.BAD_REQUEST, '分类名称最多 8 个字')
      if (cats.some((c) => c.name === n && c.id !== id)) fail(ERR.BAD_REQUEST, '已经有同名的分类了')
      let c = id ? cats.find((x) => x.id === id) : null
      if (id && !c) fail(ERR.NOT_FOUND, '分类不存在')
      if (c) Object.assign(c, { name: n, visible: !!visible })
      else {
        c = { id: nextId(cats, 'c'), name: n, hue: Math.floor(ctx.random() * 360), visible: !!visible }
        cats.push(c)
      }
      ctx.save('categories', cats)
      return c
    },

    'POST /admin/categories/move': ({ id, dir }) => {
      const cats = ctx.load('categories')
      if (cats.some((c) => c.sectionId)) fail(ERR.STATE, '玩法顺序固定')
      const i = cats.findIndex((c) => c.id === id)
      if (i < 0) fail(ERR.NOT_FOUND, '分类不存在')
      const j = i + (toInt(dir) < 0 ? -1 : 1)
      if (j >= 0 && j < cats.length) [cats[i], cats[j]] = [cats[j], cats[i]]
      ctx.save('categories', cats)
      return true
    },

    'POST /admin/categories/delete': ({ id }) => {
      const cats = ctx.load('categories')
      if (cats.some((c) => c.sectionId)) fail(ERR.STATE, '固定玩法只能隐藏')
      if (!cats.some((c) => c.id === id)) fail(ERR.NOT_FOUND, '分类不存在')
      const n = liveGoods().filter((g) => g.categoryId === id).length
      if (n) fail(ERR.STATE, `分类下还有 ${n} 件商品，请先移到别的分类或删除`)
      ctx.save('categories', cats.filter((c) => c.id !== id))
      return true
    },

    // ===== Banner =====
    'GET /admin/banners': () => {
      const goods = ctx.load('goods')
      const cats = ctx.load('categories')
      return ctx.load('banners').map((b) => {
        let linkText = '不跳转'
        let linkWarn = ''
        if (b.link?.type === 'goods') {
          const g = goods.find((x) => x.id === b.link.id)
          linkText = g ? `商品：${g.title}` : `商品 ${b.link.id}`
          if (!g || g.deleted) linkWarn = '商品已删除'
          else if (g.status !== 'on') linkWarn = '商品已下架'
          else if (!cats.some((c) => c.id === g.categoryId && c.visible)) linkWarn = '商品所属玩法已隐藏'
        } else if (b.link?.type === 'category') {
          const c = cats.find((x) => x.id === b.link.id)
          linkText = c ? `分类：${c.name}` : `分类 ${b.link.id}`
          if (!c) linkWarn = '分类已删除'
          else if (!c.visible) linkWarn = '分类已隐藏'
        }
        return { ...b, image: resolveImage(b.image), linkText, linkWarn }
      })
    },

    'POST /admin/banners/save': ({ id, title, image, link, visible = true }) => {
      const banners = ctx.load('banners')
      const t = trimStr(title)
      if (!t) fail(ERR.BAD_REQUEST, '请填写标题')
      if (textLen(t) > 20) fail(ERR.BAD_REQUEST, '标题最多 20 个字')
      const img = readImage(image, 'Banner 图片')
      const type = link?.type || 'none'
      let lk = { type: 'none', id: '' }
      if (type === 'goods') {
        findGoods(ctx.load('goods'), link.id)
        lk = { type, id: link.id }
      } else if (type === 'category') {
        if (!ctx.load('categories').some((c) => c.id === link.id)) fail(ERR.BAD_REQUEST, '请选择要跳转的分类')
        lk = { type, id: link.id }
      } else if (type !== 'none') fail(ERR.BAD_REQUEST, '跳转方式不对')
      let b = id ? banners.find((x) => x.id === id) : null
      if (id && !b) fail(ERR.NOT_FOUND, 'Banner 不存在')
      if (b) Object.assign(b, { title: t, image: img, link: lk, visible: !!visible })
      else {
        b = { id: nextId(banners, 'b'), title: t, image: img, link: lk, visible: !!visible }
        banners.push(b)
      }
      ctx.save('banners', banners)
      return { ...b, image: resolveImage(b.image) }
    },

    'POST /admin/banners/move': ({ id, dir }) => {
      const banners = ctx.load('banners')
      const i = banners.findIndex((b) => b.id === id)
      if (i < 0) fail(ERR.NOT_FOUND, 'Banner 不存在')
      const j = i + (toInt(dir) < 0 ? -1 : 1)
      if (j >= 0 && j < banners.length) [banners[i], banners[j]] = [banners[j], banners[i]]
      ctx.save('banners', banners)
      return true
    },

    'POST /admin/banners/delete': ({ id }) => {
      const banners = ctx.load('banners')
      if (!banners.some((b) => b.id === id)) fail(ERR.NOT_FOUND, 'Banner 不存在')
      ctx.save('banners', banners.filter((b) => b.id !== id))
      return true
    },

    // ===== 订单 =====
    'GET /admin/orders/list': (d, meta) => {
      const orders = ctx.load('orders')
      const res = paginate(filterOrders(orders, ctx.load('users'), d), d.page, d.size, 100)
      const c = viewContext(ctx, meta.me)
      return { ...res, list: res.list.map((o) => staffOrderView(o, c)) }
    },

    // 页签数量跟随当前筛选条件（状态除外）；不带条件时就是全店数量。
    'GET /admin/orders/counts': (d = {}) => {
      const counts = { all: 0, ...Object.fromEntries(Object.values(ORDER_STATUS).map((k) => [k, 0])) }
      for (const o of filterOrders(ctx.load('orders'), ctx.load('users'), { ...d, status: 'all' })) {
        counts.all += 1
        if (o.status in counts) counts[o.status] += 1
      }
      return counts
    },

    'GET /admin/orders/detail': ({ id }, meta) => orderDetail(id, meta.me),

    // 订单页「派单人」「打手」下拉选项：订单里出现过的人，含代为派单的管理员、已转岗或停用的员工。只给编号和姓名。
    'GET /admin/orders/filter-options': () => {
      const names = new Map(ctx.load('staff').map((s) => [s.id, s.name]))
      const dispatchers = new Set()
      const boosters = new Set()
      for (const o of ctx.load('orders')) {
        if (o.csId) dispatchers.add(o.csId)
        for (const id of assignedBoosterIds(o)) boosters.add(id)
      }
      const options = (set) => [...set].map((id) => ({ id, name: names.get(id) || id })).sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'))
      return { dispatchers: options(dispatchers), boosters: options(boosters) }
    },

    // 账号密码（仅服务中可见的字段）不导出。
    // 打手分成只给计入收入的单（管理员确认完成、没有退款），按人拆开，和后台收入统计同一口径；
    // 取消、退款、还没完成的单分成记 0，汇总这一列就是该发的数。
    'GET /admin/orders/export': (d) => {
      const users = ctx.load('users')
      const nick = new Map(users.map((u) => [u.id, u.nickname]))
      const staffName = new Map(ctx.load('staff').map((s) => [s.id, s.name]))
      const formText = (o) =>
        (o.form || [])
          .filter((f) => f.visible !== 'serving' && f.value && (!ctx.real || realFormField(f)))
          .map((f) => `${f.label}：${f.value}`)
          .join('；')
      const rows = filterOrders(ctx.load('orders'), users, d).map((o) => [
        o.id,
        STATUS_META[o.status]?.text || o.status,
        o.goods.title,
        yuan(o.goods.price),
        o.quantity,
        yuan(o.amount),
        o.userId,
        nick.get(o.userId) || '',
        formatTime(o.createdAt),
        formatTime(o.paidAt),
        formatTime(o.refundedAt),
        o.remark,
        o.adminRemark,
        formText(o),
        staffName.get(o.csId) || '',
        assignedBoosterIds(o).map((id) => staffName.get(id)).filter(Boolean).join('、'),
        o.orderTypeName,
        o.goods.deliverMode === 'service' ? `${o.ratio}%` : '',
        isIncomeOrder(o) ? '是' : '否',
        o.goods.deliverMode === 'service' ? yuan(isIncomeOrder(o) ? splitAmount(o) : 0) : '',
        isIncomeOrder(o) ? assignedBoosterIds(o).map((id) => `${staffName.get(id) || '原打手'} ${yuan(boosterSplit(o, id))}`).join('、') : '',
        formatTime(o.deliveredAt),
      ])
      return csvFile(
        '订单.csv',
        ['订单号', '状态', '商品', '单价', '数量', '订单金额', '买家ID', '买家昵称', '下单时间', '付款时间', '退款时间', '买家留言', '后台备注', '下单信息', '负责客服', '打手', '订单类型', '分成比例', '计入打手收入', '打手分成合计', '每人分成', '完成时间'],
        rows,
      )
    },

    // 订单操作都返回操作后的订单详情（和 GET /admin/orders/detail 一样）
    'POST /admin/orders/cancel': ({ orderId, reason }, meta) => orderDetail(svc.adminCancel(orderId, reason, meta.me).id, meta.me),
    'POST /admin/orders/deliver': ({ orderId, groups, fromStock }, meta) => orderDetail(svc.adminDeliver(orderId, { groups, fromStock }, meta.me).id, meta.me),
    'POST /admin/orders/refund': ({ orderId, reason }, meta) => orderDetail(svc.adminRefund(orderId, reason, meta.me).id, meta.me),
    'POST /admin/orders/review': ({ orderId, approve, reason }, meta) => orderDetail(svc.reviewRefund(orderId, !!approve, reason, meta.me).id, meta.me),
    'POST /admin/orders/aftersale': ({ orderId, reason }, meta) => orderDetail(svc.staffRequestRefund(orderId, reason, meta.me).id, meta.me),
    'POST /admin/orders/remark': ({ orderId, remark }, meta) => orderDetail(svc.adminRemark(orderId, remark).id, meta.me),

    // ===== 用户 =====
    'GET /admin/families': (d) => familyList(ctx, d),

    // 每个顾客编号只计一次，商城登录的开通状态与是否已有订单无关。
    'GET /admin/users/overview': () => {
      const thresholds = ctx.settings().vipThresholds
      const users = ctx.load('users')
      return {
        ...usersOverview(users, ctx.load('orders'), thresholds, now()),
        managedCount: users.filter(u => u.managed).length,
        roster: rosterOverview(ctx.load('customers'), thresholds.length),
      }
    },

    // 筛选：keyword（昵称 / ID / 手机）、vip（0~6）、active（active30 | silent30 | never）、status、joinedFrom / joinedTo
    // 排序：orderBy = spent | orders | lastAt | joinedAt，order = asc | desc
    'GET /admin/users/list': (d) => {
      const res = paginate(userRows(d), d.page, d.size, 100)
      return {
        ...res,
        list: res.list.map((r) => ({
          id: r.user.id,
          nickname: r.user.nickname,
          avatarColor: r.user.avatarColor,
          ...(ctx.real && { avatar: r.user.avatar || '', kookAvatar: r.kookProfile?.avatar || '', kookProfile: r.kookProfile }),
          phone: maskPhone(r.user.phone),
          birthday: r.user.birthday || '',
          status: r.user.status,
          ...(r.user.managed && { managed: true }),
          roster: r.roster,
          joinedAt: r.user.joinedAt,
          vipLevel: r.vipLevel,
          vipFloored: r.vipLevel > r.spentLevel, // 等级由顾客名册保底抬高
          spent: r.sum.spent,
          spendCount: r.sum.spendCount,
          avg: r.avg,
          lastAt: r.sum.lastAt,
          activity: r.activity,
          isMe: !ctx.real && r.user.id === CURRENT_USER_ID,
        })),
      }
    },

    'GET /admin/users/detail': ({ id }, meta) => {
      const users = ctx.load('users')
      const u = findUser(users, id)
      const roster = rosterOf(u.id)
      const profile = roster?.kookId ? ctx.kookProfiles?.().get(roster.kookId) : null
      const mine = ctx.load('orders').filter((o) => o.userId === u.id)
      const s = summarizeByUser(mine).get(u.id) || EMPTY_SUMMARY
      const t = now()
      return {
        // 客服只接收用户已确认的成员，生日和完整小窝名单仍限管理员。
        ...(u.familyLockedAt != null && { vipFamily: lockedFamily(u, viewContext(ctx).staffById, true) }),
        id: u.id,
        nickname: u.nickname,
        avatarColor: u.avatarColor,
        ...(ctx.real && { avatar: u.avatar || '', kookAvatar: profile?.avatar || '' }),
        phone: u.phone,
        email: u.email,
        bio: u.bio,
        status: u.status,
        joinedAt: u.joinedAt,
        adminRemark: u.adminRemark,
        isMe: !ctx.real && u.id === CURRENT_USER_ID,
        managed: !!u.managed,
        registeredAt: u.managed ? null : u.registeredAt || u.joinedAt,
        vip: vipProgress(s.spent, ctx.settings().vipThresholds, u.vipFloor),
        // 顾客名册只给管理员；客服只看到等级本身。
        roster: meta.me.role === 'admin' ? roster : null,
        ...(ctx.real && meta.me.role === 'admin' && { kookProfile: profile || null }),
        summary: { ...s, avg: s.spendCount ? Math.round(s.spent / s.spendCount) : 0, orderCount: mine.length },
        activity: activityOf(s, t),
        ...userSpendDetail(mine, ctx.load('categories'), t),
      }
    },

    'GET /admin/users/export': (d) => {
      const rows = userRows(d).map((r) => [
        r.user.id,
        r.user.nickname,
        r.user.phone,
        r.user.email,
        r.user.birthday || '',
        VIP_NAMES[r.vipLevel],
        yuan(r.sum.spent),
        r.sum.spendCount,
        yuan(r.avg),
        r.sum.refundCount,
        formatTime(r.sum.firstAt),
        formatTime(r.sum.lastAt),
        formatTime(r.user.joinedAt),
        r.user.status === 'disabled' ? '禁止下单' : '正常',
        r.user.adminRemark,
        r.user.managed ? '未注册' : '已注册',
        r.roster?.kookName || '',
        r.roster?.kookId || '',
        r.roster?.source || '商城注册',
      ])
      return csvFile('顾客.csv', ['用户ID', '昵称', '手机', '邮箱', '生日', 'VIP', '累计消费', '有效订单', '客单价', '退款次数', '首次下单', '最近下单', '建档时间', '状态', '后台备注', '商城注册', 'KOOK 昵称', 'KOOK ID', '来源'], rows)
    },

    'POST /admin/users/status': ({ id, status }) => {
      if (status !== 'active' && status !== 'disabled') fail(ERR.BAD_REQUEST, '状态不对')
      const users = ctx.load('users')
      const u = findUser(users, id)
      u.status = status
      ctx.save('users', users)
      return { id: u.id, status: u.status }
    },

    'POST /admin/users/remark': ({ id, remark }) => {
      const r = trimStr(remark)
      if (textLen(r) > 200) fail(ERR.BAD_REQUEST, '备注最多 200 个字')
      const users = ctx.load('users')
      const u = findUser(users, id)
      u.adminRemark = r
      ctx.save('users', users)
      return { id: u.id, adminRemark: u.adminRemark }
    },

    // ===== 设置 =====
    'GET /admin/settings': () => settingsView(ctx, ctx.settings()),

    'POST /admin/settings': (patch) => {
      const current = ctx.settings()
      if ('expectedSettings' in patch && !matchesSettingsBase(patch, settingsView(ctx, current))) {
        fail(ERR.STATE, '其他管理员已修改相关设置，请重新载入后再保存')
      }
      const s = readSettings(patch, current, now())
      // 未刷新的旧页面会把过期的映射夹在整份设置里发来，不能默默覆盖或部分保存。
      if (!('expectedSettings' in patch) && needsSettingsBase(patch)) {
        fail(ERR.STATE, '页面版本已更新，请刷新页面并核对 KOOK 身份组后重新保存')
      }
      ctx.save('settings', s)
      return settingsView(ctx, s)
    },

    // 假数据模式：恢复全部初始演示数据（商城和后台一起，登录也会失效）
    'POST /admin/dev/reset': () => {
      if (ctx.real) fail(ERR.FORBIDDEN, '正式店铺不能重置演示数据')
      ctx.db.resetAll()
      return true
    },
  }
}
