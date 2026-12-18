// 打手个人战报与管理员经营报告。只在主服务内运行，复用现有 KOOK 客户端，独立于派单频道通知。
import { readFileSync } from 'node:fs'
import { DAY } from '../src/mock/util.js'
import { boosterReportStats } from './booster-report-stats.mjs'
import { shopReportStats } from './shop-report-stats.mjs'
import { midnight, reportCard, shopReportCard, reportPeriod, requestedPeriod } from './kook-report-card.mjs'

const TYPES = {
  adminDaily: { role: 'admin', period: 'daily', setting: 'reportAdminDaily' },
  adminWeekly: { role: 'admin', period: 'weekly', setting: 'reportAdminWeekly' },
  daily: { role: 'booster', period: 'daily', setting: 'reportDaily' },
  weekly: { role: 'booster', period: 'weekly', setting: 'reportWeekly' },
}
const ELIGIBLE = `role=? AND status='active' AND length(password_hash)>0 AND must_change_password=0
  AND length(kook_id) BETWEEN 1 AND 20 AND kook_id NOT GLOB '*[^0-9]*' AND kook_id <> '1'`
const isDue = (k, kind, end) => k[TYPES[kind].setting + 'Enabled'] === true && k[TYPES[kind].setting + 'Since'] < end
const jobKey = (job) => [job.kind, job.period_end, job.staff_id]
const keyWhere = 'kind=? AND period_end=? AND staff_id=?'

export function createReports({ db, call, now = Date.now, timers = globalThis, log = console }) {
  const { sql } = db
  const settings = () => db.load('settings').kook || {}
  let timer, closed = false, lastDay = null, pausedUntil = 0
  const snapshots = new Map()
  const cooldown = new Map()

  db.transaction(() => {
    sql.exec(readFileSync(new URL('./kook-reports.sql', import.meta.url), 'utf8'))
    // 发送过程中重启时，对方可能已收到卡片，不能盲目再发。
    sql.exec("UPDATE kook_report_jobs SET status='failed' WHERE status='sending'")
  })

  function status() {
    const count = sql.prepare('SELECT count(*) AS n FROM staff WHERE ' + ELIGIBLE)
    const latest = []
    for (const kind of Object.keys(TYPES)) {
      const row = sql.prepare('SELECT max(period_end) AS end FROM kook_report_runs WHERE kind=?').get(kind)
      if (row.end == null) continue
      const result = { kind, label: reportPeriod(TYPES[kind].period, row.end).label, pending: 0, sent: 0, failed: 0, skipped: 0 }
      for (const r of sql.prepare(`SELECT status, count(*) AS n FROM kook_report_jobs
        WHERE kind=? AND period_end=? GROUP BY status`).all(kind, row.end)) {
        if (r.status === 'queued' || r.status === 'sending') result.pending += r.n
        else result[r.status] = r.n
      }
      latest.push(result)
    }
    return { eligible: count.get('booster').n, adminEligible: count.get('admin').n, latest }
  }

  // 缺席午夜时只补本日零点的批次。一次固定当时的名单，重启不会给后来绑定的员工补发。
  function prepareDay(end) {
    const k = settings()
    db.transaction(() => {
      sql.prepare("UPDATE kook_report_jobs SET status='skipped' WHERE status='queued' AND period_end<?").run(end)
      sql.prepare('DELETE FROM kook_report_runs WHERE period_end<?').run(end - 35 * DAY)
      for (const kind of Object.keys(TYPES)) {
        if (!isDue(k, kind, end) || reportPeriod(TYPES[kind].period, end).to !== end) continue
        if (!sql.prepare('INSERT OR IGNORE INTO kook_report_runs(kind,period_end) VALUES(?,?)').run(kind, end).changes) continue
        sql.prepare(`INSERT INTO kook_report_jobs(kind, period_end, staff_id, kook_id, next_at)
          SELECT ?, ?, id, kook_id, ? FROM staff WHERE ${ELIGIBLE}`).run(kind, end, end, TYPES[kind].role)
      }
    })
    snapshots.clear()
    lastDay = end
  }

  // 统计只读订单和必要的操作事件，不加载联系方式、游戏资料、表单及报单图片。
  function reportOrders() {
    const orders = new Map()
    for (const row of sql.prepare('SELECT id,doc FROM orders').iterate()) {
      const o = JSON.parse(row.doc)
      o.events = []
      orders.set(row.id, o)
    }
    const events = sql.prepare(`SELECT order_id, doc->>'kind' AS kind, doc->>'byId' AS byId, doc->>'at' AS at
      FROM order_events WHERE doc->>'kind' IN ('dispatch','redispatch','accept','decline','giveup')
      ORDER BY order_id,position`)
    for (const event of events.iterate()) orders.get(event.order_id)?.events.push(event)
    return [...orders.values()]
  }

  function personalStats(period) {
    return boosterReportStats(reportOrders(), period.from, period.to, sql)
  }

  function contentFor(job, k) {
    const { role, period: unit } = TYPES[job.kind]
    const period = reportPeriod(unit, job.period_end)
    if (!snapshots.has(job.kind)) {
      const result = role === 'admin'
        ? shopReportCard(period, shopReportStats(reportOrders(), period.from, period.to, sql), db.load('settings').shopName, now())
        : personalStats(period)
      snapshots.set(job.kind, result)
    }
    const snapshot = snapshots.get(job.kind)
    return role === 'admin' ? snapshot : reportCard(period, snapshot.get(job.staff_id), k.reportQueryEnabled)
  }

  function finish(job, state) {
    sql.prepare('UPDATE kook_report_jobs SET status=? WHERE ' + keyWhere).run(state, ...jobKey(job))
  }

  async function sendJob(job) {
    // 即使排队期间换绑、转岗、停用或重置了密码，也不能把原打手的收入发给其他人。
    const k = settings()
    const active = sql.prepare('SELECT 1 FROM staff WHERE id=? AND kook_id=? AND ' + ELIGIBLE).get(job.staff_id, job.kook_id, TYPES[job.kind].role)
    if (!active || !isDue(k, job.kind, job.period_end)) return finish(job, 'skipped')
    const content = contentFor(job, k)
    sql.prepare("UPDATE kook_report_jobs SET status='sending',attempts=attempts+1 WHERE " + keyWhere).run(...jobKey(job))
    try {
      await call('/direct-message/create', { type: 10, target_id: job.kook_id, content })
      if (!closed) finish(job, 'sent')
    } catch (error) {
      if (closed) return
      // 令牌失效时整批暂停，单人的拒收不影响其他人。网络超时不确定是否送达，不重复推送。
      if (error.status === 401 || [401, 40100, 40101, 40102, 40103].includes(error.code)) {
        const retryAt = now() + 5 * 60e3
        sql.prepare("UPDATE kook_report_jobs SET status='queued',next_at=? WHERE " + keyWhere).run(retryAt, ...jobKey(job))
        log.warn('KOOK 战报发送暂缓，请检查机器人令牌')
        return retryAt
      }
      if (Number.isFinite(error.retryAt)) {
        const retryAt = Math.max(now() + 1000, error.retryAt)
        if (job.attempts < 4) {
          sql.prepare("UPDATE kook_report_jobs SET status='queued',next_at=? WHERE " + keyWhere).run(retryAt, ...jobKey(job))
          return retryAt
        }
        finish(job, 'failed')
        return retryAt
      }
      finish(job, 'failed')
      log.warn('KOOK 战报发送失败', job.kind, error.code || error.status || '网络异常')
    }
  }

  // 按绝对北京时间唤醒，日界与周界重合时分别排两份。串行调用，避免抢占派单通知的额度。
  function schedule(at, failed = false) {
    if (closed) return
    const t = now()
    const next = failed ? at : Math.min(at, lastDay + DAY, t + 60e3)
    timer = timers.setTimeout(tick, Math.max(1, next - t))
    timer.unref?.()
  }

  async function tick() {
    if (closed) return
    try {
      const end = midnight(now())
      if (end !== lastDay) prepareDay(end)
      if (pausedUntil > now()) return schedule(pausedUntil)
      const job = sql.prepare("SELECT * FROM kook_report_jobs WHERE status='queued' ORDER BY next_at, rowid LIMIT 1").get()
      if (!job) snapshots.clear()
      if (!job || job.next_at > now()) return schedule(job?.next_at ?? Infinity)
      const retryAt = await sendJob(job)
      if (closed) return
      if (retryAt) {
        pausedUntil = retryAt
        sql.prepare("UPDATE kook_report_jobs SET next_at=? WHERE status='queued' AND next_at<?").run(retryAt, retryAt)
      }
      schedule(retryAt ?? now() + 1000)
    } catch {
      log.error('KOOK 战报任务异常，稍后重试')
      schedule(now() + 60e3, true)
    }
  }

  async function onMessage(event) {
    if (closed || !call || event.channel_type !== 'PERSON' || ![1, 9].includes(event.type)) return
    const at = now()
    const period = requestedPeriod(event.content, at)
    if (!period || at < pausedUntil || !settings().reportQueryEnabled) return
    const user = String(event.author_id ?? '')
    const id = String(event.msg_id ?? '')
    const author = event.extra?.author
    if (author?.bot || (author?.id != null && String(author.id) !== user) || !/^[\w-]{1,64}$/.test(id)) return
    const staff = sql.prepare('SELECT id FROM staff WHERE kook_id=? AND ' + ELIGIBLE).get(user, 'booster')
    if (!staff) return
    // 与卡片点击共用七天事件去重；不保存私信、报表或收入。
    const fresh = db.transaction(() => {
      sql.prepare('DELETE FROM kook_clicks WHERE at<?').run(at - 7 * DAY)
      return sql.prepare('INSERT OR IGNORE INTO kook_clicks(event_id,at) VALUES(?,?)').run(id, at).changes
    })
    if (!fresh) return
    const recent = (cooldown.get(user) || []).filter(t => t > at - 60e3)
    if (recent.length >= 10) return
    cooldown.set(user, [...recent, at])
    const content = reportCard(period, personalStats(period).get(staff.id), true)
    try {
      await call('/direct-message/create', { type: 10, target_id: user, content, reply_msg_id: id })
    } catch (error) {
      if (Number.isFinite(error.retryAt)) pausedUntil = error.retryAt
      log.warn('KOOK 个人战报查询回复失败', error.code || error.status || '网络异常')
    }
  }

  if (call) {
    timer = timers.setTimeout(tick, 0)
    timer.unref?.()
  }

  return {
    onMessage, status,
    close() {
      closed = true
      timers.clearTimeout(timer)
      snapshots.clear()
      cooldown.clear()
    },
  }
}
