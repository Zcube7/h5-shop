// 所有区间左闭右开。平移八小时再用 UTC 取整，避免受运行机器时区和夏令时影响。
import { DAY } from '../src/mock/util.js'
import { EMPTY_BOOSTER_REPORT } from './booster-report-stats.mjs'

const OFFSET = 8 * 3600e3
export const midnight = (at) => Math.floor((at + OFFSET) / DAY) * DAY - OFFSET
const date = (at) => new Date(at + OFFSET).toISOString().slice(0, 10)
const time = (at) => new Date(at + OFFSET).toISOString().slice(11, 16)

export function reportPeriod(kind, at, current = false) {
  const today = midnight(at)
  const weekly = kind === 'weekly'
  const daysSinceMonday = (new Date(today + OFFSET).getUTCDay() + 6) % 7
  const start = weekly ? today - daysSinceMonday * DAY : today
  const from = current ? start : start - (weekly ? 7 : 1) * DAY
  const to = current ? at + 1 : start
  const label = weekly ? date(from) + ' 至 ' + date(to - 1) : date(from)
  return { kind, from, to, label, current }
}

const commands = new Map([
  ['战报', ['daily', true]], ['日报', ['daily', true]], ['今日战报', ['daily', true]],
  ['昨日战报', ['daily', false]], ['周报', ['weekly', true]],
  ['本周战报', ['weekly', true]], ['上周战报', ['weekly', false]],
])

export function requestedPeriod(content, now) {
  if (typeof content !== 'string') return
  const request = commands.get(content.trim())
  if (request) return reportPeriod(request[0], now, request[1])
}

const amount = new Intl.NumberFormat('zh-CN', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
function duration(seconds) {
  if (seconds == null) return '—'
  if (seconds < 60) return seconds + ' 秒'
  return Math.floor(seconds / 60) + ' 分 ' + seconds % 60 + ' 秒'
}

const md = content => ({ type: 'kmarkdown', content })
const note = content => ({ type: 'context', elements: [{ type: 'plain-text', content }] })

// 只用数值和时间拼卡片，不拼接客户/员工资料、订单号、频道链接或自由文本。
export function reportCard(period, s = EMPTY_BOOSTER_REPORT, queryEnabled = false) {
  const weekly = period.kind === 'weekly'
  const rate = s.applications ? Number((100 * s.wins / s.applications).toFixed(1)) + '%' : '—'
  const heading = period.current ? (weekly ? '本周战报' : '今日战报') : (weekly ? '个人周报' : '个人日报')
  return JSON.stringify([{
    type: 'card', theme: weekly ? 'success' : 'info', size: 'lg',
    modules: [
      { type: 'header', text: { type: 'plain-text', content: '📊 ' + heading } },
      note(period.label + (period.current ? ' · 截至 ' + time(period.to - 1) : '') + ' · 北京时间'),
      { type: 'section', text: md('完成 **' + s.completed + ' 单**　·　预计收入 **¥ ' + amount.format(s.income / 100) + '**') },
      { type: 'divider' },
      { type: 'section', text: md([
        '双人完单　' + s.teamOrders + ' 单',
        '服务顾客　' + s.customers + ' 人，其中回头客 ' + s.returningCustomers + ' 人',
        '抢单成功率　**' + rate + '**' + (s.applications ? '（获派 ' + s.wins + ' / 有效报名 ' + s.applications + '）' : '（暂无有效报名）'),
        '平均接单耗时　' + duration(s.avgAcceptSeconds),
        '接单 ' + s.accepted + ' 次　·　拒单 ' + s.declined + ' 次　·　退单 ' + s.giveUps + ' 次',
      ].join('\n')) },
      note('仅统计本人完单分成，双人单已拆分。售后及分成调整以后台为准。'),
      ...(queryEnabled ? [note('私信查询　今日战报 / 昨日战报 / 本周战报 / 上周战报')] : []),
    ],
  }])
}

export function shopReportCard(period, s, shopName, asOf) {
  const name = String(shopName || '店铺').replace(/[\r\n]/g, ' ').replaceAll('(', '（').replaceAll(')', '）')
  const title = period.kind === 'weekly' ? '经营周报' : '经营日报'
  const section = lines => ({ type: 'section', text: md(lines.join('\n')) })
  return JSON.stringify([{
    type: 'card', theme: 'secondary', size: 'lg',
    modules: [
      { type: 'header', text: { type: 'plain-text', content: name + ' · ' + title } },
      note(period.label + ' · 北京时间 · 仅管理员'),
      section([
        '**经营情况**',
        '成交额　**¥ ' + amount.format(s.gmv / 100) + '**　·　退款额　¥ ' + amount.format(s.refundAmount / 100),
        '成交 ' + s.paidOrders + ' 单　·　完成 ' + s.completed + ' 单',
        '首单新客 ' + s.newCustomers + ' 人　·　申请售后 ' + s.aftersales + ' 单',
      ]),
      { type: 'divider' },
      section([
        '**人员与派单**',
        '接单打手　' + s.activeBoosters + ' 人',
        '首次派单等待　平均 ' + duration(s.avgDispatchSeconds) + '　·　最长 ' + duration(s.maxDispatchSeconds),
      ]),
      { type: 'divider' },
      section([
        '**当前待办**　' + date(asOf) + ' ' + time(asOf),
        '待派单 ' + s.pendingDispatch + '　·　待开始 ' + s.pendingStart,
        '报单待审 ' + s.pendingReports + '　·　售后待处理 ' + s.pendingAftersales,
      ]),
      note('服务单在首次开工时计成交，退款单列。待办含往期未处理事项。'),
    ],
  }])
}
