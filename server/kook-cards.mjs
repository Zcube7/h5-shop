// KOOK 卡片内容。纯函数：只根据订单当前状态生成卡片，不访问网络或数据库。
// 卡片只含商品、套餐、数量、金额、人数和员工昵称，不含买家资料、备注、报名名单或截图。
import { createHash } from 'node:crypto'
import { STATUS_META } from '../src/constants/order.js'
import { acceptedBoosterIds, assignedBoosterIds } from '../src/mock/dispatch.js'
import { hallCapacity, hallOpen } from '../src/mock/hall.js'
import { canRelease } from '../src/mock/orders.js'
import { hallAudience, oneLine, orderSummary } from '../src/utils/broadcast.js'
import { renderBoosterUpgradeText, renderVipUpgradeText } from '../src/utils/kookUpgradeCard.js'

// 拒单原因只能从固定按钮里选。需要说明其他原因时去网页填写。
export const DECLINE_REASONS = ['时间冲突', '暂时离开', '专区不熟']

// KMarkdown 的强调、链接、引用、提及等语法全部转义，动态字段只能是普通文字。
export const md = (value) => oneLine(value).replace(/[\\*~[\]()>\-_`:|#]/g, '\\$&')
// 纯文字也换掉半角括号，避免 (met)、(rol)、(chn) 这类提及语法在任何位置生效。
const plain = (value, max = 100) => oneLine(value).replaceAll('(', '（').replaceAll(')', '）').slice(0, max)
const met = (kookId) => (/^\d{1,20}$/.test(kookId || '') ? `(met)${kookId}(met)` : '')

const text = (content) => ({ type: 'plain-text', content })
const kmd = (content) => ({ type: 'kmarkdown', content })
const header = (content) => ({ type: 'header', text: text(plain(content)) })
const section = (content) => ({ type: 'section', text: kmd(content) })
const context = (content) => ({ type: 'context', elements: [kmd(content)] })
const actions = (...buttons) => ({ type: 'action-group', elements: buttons.filter(Boolean).slice(0, 4) })
const button = (label, theme, value) => ({ type: 'button', theme, click: 'return-val', value, text: text(label) })
const link = (label, url) => url && { type: 'button', theme: 'info', click: 'link', value: url, text: text(label) }
const pack = (theme, modules) => [{ type: 'card', theme, size: 'lg', modules: modules.filter(Boolean) }]

export const digestOf = (content) => createHash('sha256').update(content).digest('hex').slice(0, 32)

function closedState(o) {
  if (o.status === 'dispatching' && o.releasedAt != null) return '已开放报名'
  if (o.status === 'dispatching') return '待派单'
  if (o.status === 'assigned') return '已派单，等待打手接单'
  return STATUS_META[o.status]?.text || '订单状态已更新'
}

// 有绑定 KOOK 时真正 @ 到人，没有绑定时只显示昵称。
function mention(booster, staffById) {
  return met(staffById.get(booster.id)?.kookId) || '＠' + md(booster.name || staffById.get(booster.id)?.name || '打手')
}

const pageLink = (origin, hash) => (origin ? origin + '/admin.html#' + hash : null)

/** 客服频道：新预约。未开放报名时可直接开放 1 人或 2 人报名。 */
function createdCard(o, { staffById, origin }) {
  const live = canRelease(o)
  const s = orderSummary(o)
  const preferred = hallAudience(o, 2).preferred
  // 需要人数不能少于买家指定人数，与 release() 的校验一致。
  const sizes = [1, 2].filter((n) => n >= preferred.length)
  return {
    live,
    cards: pack(live ? 'warning' : 'secondary', [
      header('新预约 · ' + s.title),
      section([md(s.option), md(s.line), '订单号 ' + md(o.id),
        preferred.length ? '买家指定：' + preferred.map((b) => md(b.name || staffById.get(b.id)?.name)).join('、') : '买家未指定打手',
      ].filter(Boolean).join('\n')),
      context(live ? '待派单 · 可在下方直接开放报名，派单请到派单台' : closedState(o)),
      live && actions(...sizes.map((n) => button(`开放 ${n} 人报名`, 'primary', `release:${o.id}:${n}:${o.amount}`)),
        link('打开派单台', pageLink(origin, '/work'))),
    ]),
  }
}

/** 打手频道：开放报名。点名规则与「复制播报」一致。 */
function releasedCard(o, card, { staffById, origin, kook }) {
  const live = hallOpen(o) && o.releasedAt != null && card.ref === o.releasedAt
  const size = hallCapacity(o)
  const audience = hallAudience(o, size)
  const s = orderSummary(o, size)
  const names = [
    ...(audience.everyone && kook.mentionAll ? ['(met)all(met)'] : []),
    ...audience.preferred.map((b) => mention(b, staffById)),
  ]
  let state = '报名中 · 报名后由客服确认人选'
  if (!live) state = o.status === 'cancelled' ? '订单已取消' : o.status === 'dispatching' ? '报名已结束' : '已派出，报名结束'
  return {
    live,
    cards: pack(live ? 'primary' : 'secondary', [
      header(`${audience.targeted ? '定向通知' : '抢单大厅'} · ${s.title}`),
      live && names.length && section(names.join(' ')),
      section([md(s.option), md(s.line), '订单号 ' + md(o.id)].join('\n')),
      context(state),
      live && actions(button('报名', 'primary', `apply:${o.id}`), size === 2 && button('组队报名', 'success', `pair:${o.id}`),
        button('撤回报名', 'secondary', `withdraw:${o.id}`), link('打开报名页', pageLink(origin, '/b/hall/' + encodeURIComponent(o.id)))),
    ]),
  }
}

/** 打手频道：派单或改派。@ 被派的打手，可直接接单或按固定原因拒单。 */
function dispatchedCard(o, card, { staffById, origin }) {
  // 只有本轮的卡片显示人选。改派或退回后订单里已是新人选或为空，旧卡片不再显示名字。
  const current = card.ref === o.dispatchedAt
  const live = o.status === 'assigned' && current
  const ids = assignedBoosterIds(o)
  const accepted = acceptedBoosterIds(o)
  const team = ids.map((id) => ({ id, name: staffById.get(id)?.name || '打手' }))
  const s = orderSummary(o)
  let state
  if (live) state = team.map((b) => `${md(b.name)} ${accepted.includes(b.id) ? '已接单' : '待接单'}`).join('，')
  else if (o.dispatchedAt != null && card.ref !== o.dispatchedAt && o.status === 'assigned') state = '已改派，请查看新的派单消息'
  else if (o.status === 'dispatching') state = '已退回待派单'
  else if (o.status === 'awaitingStart') state = '全员已接单，等待客服开始服务'
  else state = closedState(o)
  return {
    live,
    cards: pack(live ? 'warning' : 'secondary', [
      header('派单 · ' + s.title),
      current && team.length > 0 && section((live ? team.map((b) => mention(b, staffById)) : team.map((b) => md(b.name))).join(' ')),
      section([md(s.option), md(s.line), '订单号 ' + md(o.id)].join('\n')),
      context(state),
      live && actions(button('接单', 'success', `accept:${o.id}`), link('我的接单', pageLink(origin, '/b/work'))),
      live && actions(...DECLINE_REASONS.map((r, i) => button('拒单：' + r, 'danger', `decline:${o.id}:${i}`))),
      live && context('其他拒单原因请在后台「我的接单」填写'),
    ]),
  }
}

const renderers = { created: createdCard, released: releasedCard, dispatched: dispatchedCard }

/** 返回 { live, content, digest }。card 为已发出的卡片记录，新卡片传入本轮的 ref。 */
export function renderCard(kind, order, card, env) {
  const view = kind === 'created' ? createdCard(order, env) : renderers[kind](order, card, env)
  const content = JSON.stringify(view.cards)
  return { live: view.live, content, digest: digestOf(content) }
}

/** 本轮对应的时间：新卡片和卡片记录都用它判断是不是当前这一轮。 */
export function refOf(kind, o) {
  return kind === 'created' ? o.createdAt : kind === 'released' ? o.releasedAt : o.dispatchedAt
}

/** 管理员「发送测试卡片」。按钮用于确认机器人在线及点击人绑定的员工。 */
export function testCard(shopName, at) {
  return JSON.stringify(pack('info', [
    header('KOOK 通知测试 · ' + (shopName || '玩神电竞')),
    section('这是一张测试卡片，发送时间 ' + md(new Date(at + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' '))),
    actions(button('点我测试', 'primary', 'ping:test')),
    context('点击后只有你能看到回复，并显示你的 KOOK 账号绑定的员工'),
  ]))
}

/** 新人进服欢迎私信卡片。正文支持 KMarkdown 与服务器自定义表情，配图按需附带。 */
export function welcomeCard({ content, image }) {
  const textBody = String(content ?? '').trim()
  const imageSrc = String(image ?? '').trim()
  const modules = []
  if (textBody) modules.push(section(textBody))
  if (imageSrc) modules.push({ type: 'container', elements: [{ type: 'image', src: imageSrc, size: 'lg' }] })
  if (!modules.length) return ''
  return JSON.stringify([{ type: 'card', theme: 'invisible', size: 'lg', modules }])
}

function dmMediaCard({ theme = 'warning', textBody = '', image = '' }) {
  const body = String(textBody ?? '').trim()
  const imageSrc = String(image ?? '').trim()
  const modules = []
  if (body) modules.push(section(body))
  if (imageSrc) modules.push({ type: 'container', elements: [{ type: 'image', src: imageSrc, size: 'lg' }] })
  if (!modules.length) return ''
  return JSON.stringify([{ type: 'card', theme, size: 'lg', modules }])
}

/** 顾客消费升 VIP 私信贺卡。 */
export function vipUpgradeCard({ template, image, name, shopName, levelNum, oldLevelNum, roleName }) {
  const textBody = renderVipUpgradeText(template, { name, shopName, levelNum, oldLevelNum, roleName })
  return dmMediaCard({ theme: 'warning', textBody, image })
}

/** 打手等级晋升私信贺卡。 */
export function boosterUpgradeCard({ template, image, name, shopName, rank, oldRank, roleName }) {
  const textBody = renderBoosterUpgradeText(template, { name, shopName, rank, oldRank, roleName })
  return dmMediaCard({ theme: 'success', textBody, image })
}
