import { ApiError } from '../src/api/errors.js'
import { acceptedBoosterIds, assignedBoosterIds } from '../src/mock/dispatch.js'
import { boosterSplit } from '../src/mock/stats.js'

const json = JSON.stringify
const edited = (a, b) => json(a) !== json(b)

// 将表单、截图说明和事件独立存储。业务层读到与商城一致的订单快照。
// onWrite 在同一事务内收到新旧订单，只能做同步的本地写入（例如 KOOK 待发队列）。
export function orderRepository(sql, onWrite) {
  function load() {
    const parents = new Map()
    const rows = sql.prepare('SELECT o.id,o.version,o.doc,d.* FROM orders o JOIN order_details d ON o.id=d.order_id ORDER BY o.created_at DESC,o.rowid DESC').all()
    for (const r of rows) {
      parents.set(r.id, {
        ...JSON.parse(r.doc), version: r.version, contactType: r.contact_type, contact: r.contact,
        gameId: r.game_id, teamCode: r.team_code || '', remark: r.remark, form: JSON.parse(r.form),
        events: [], reports: [],
      })
    }
    for (const row of sql.prepare('SELECT order_id,doc FROM order_events ORDER BY order_id,position').all()) {
      parents.get(row.order_id).events.push(JSON.parse(row.doc))
    }
    for (const row of sql.prepare('SELECT order_id,doc FROM order_reports ORDER BY order_id,position').all()) {
      parents.get(row.order_id).reports.push(JSON.parse(row.doc))
    }
    return [...parents.values()]
  }

  function syncMembers(old, o, now) {
    const ids = assignedBoosterIds(o)
    const accepted = acceptedBoosterIds(o)
    if (edited(assignedBoosterIds(old), ids)) {
      sql.prepare('UPDATE order_assignments SET ended_at=? WHERE order_id=? AND ended_at IS NULL').run(now, o.id)
      for (const id of ids) {
        sql.prepare('INSERT INTO order_assignments(order_id,staff_id,round,dispatched_at,accepted,share) VALUES(?,?,?,?,?,?)')
          .run(o.id, id, o.version, o.dispatchedAt, Number(accepted.includes(id)), boosterSplit(o, id))
      }
    } else {
      for (const id of ids) {
        sql.prepare('UPDATE order_assignments SET accepted=?,share=? WHERE order_id=? AND staff_id=? AND ended_at IS NULL')
          .run(Number(accepted.includes(id)), boosterSplit(o, id), o.id, id)
      }
    }
    const entries = o.hallEntries || []
    const prior = old.hallEntries || []
    const same = (list, e) => list.some(v => v.at === e.at && !edited(v.ids, e.ids))
    for (const e of prior.filter(e => !same(entries, e))) {
      for (const id of e.ids) {
        sql.prepare('UPDATE hall_applications SET withdrawn_at=? WHERE order_id=? AND staff_id=? AND withdrawn_at IS NULL').run(now, o.id, id)
      }
    }
    for (const e of entries.filter(e => !same(prior, e))) {
      for (const id of e.ids) {
        sql.prepare('INSERT INTO hall_applications(order_id,staff_id,group_id,applied_at) VALUES(?,?,?,?)')
          .run(o.id, id, o.id + '/' + o.version + '/' + e.ids[0], e.at)
      }
    }
  }

  function write(old, o, actor, now) {
    if (old && !edited(old, o)) return
    if (old && old.version !== o.version) throw new ApiError(409, '订单已更新，请刷新后重试')
    o.version = (old?.version || 0) + 1
    const { version, contactType, contact, gameId, teamCode, form, remark, reports, events, ...doc } = o
    if (!old) sql.prepare('INSERT INTO orders(id,version,doc) VALUES(?,?,?)').run(o.id, version, json(doc))
    else if (sql.prepare('UPDATE orders SET version=?,doc=? WHERE id=? AND version=?')
      .run(version, json(doc), o.id, old.version).changes !== 1) throw new ApiError(409, '派单信息已变化，请刷新后重试')
    sql.prepare('INSERT OR REPLACE INTO order_details(order_id,contact_type,contact,game_id,team_code,form,remark) VALUES(?,?,?,?,?,?,?)')
      .run(o.id, contactType, contact, gameId, teamCode || null, json(form), remark || '')
    for (const [key, entries] of Object.entries({ reports, events })) {
      const put = sql.prepare('INSERT OR REPLACE INTO order_' + key + '(order_id,position,doc) VALUES(?,?,?)')
      entries.forEach((row, i) => {
        if (edited(old?.[key]?.[i], row)) put.run(o.id, i, json(row))
      })
    }
    syncMembers(old || {}, o, now)
    if (o.status === 'refunding' && old?.status !== 'refunding') {
      sql.prepare('INSERT INTO aftersales(order_id,requested_at,reason) VALUES(?,?,?)').run(o.id, o.refundRequestedAt, o.refundReason)
    }
    if (old?.status === 'refunding' && o.status !== 'refunding') {
      const result = o.status === 'refunded' ? 'approved' : actor.startsWith('buyer:') ? 'cancelled' : 'rejected'
      sql.prepare('UPDATE aftersales SET result=?,reviewed_at=?,reviewed_by=?,response=? WHERE order_id=? AND result IS NULL')
        .run(result, now, actor, o.refundRejectReason || '', o.id)
    }
    const { optionId, vipLevel, weeklyBenefit, rate, basePrice, benefit, price } = o.goods
    sql.prepare('INSERT OR REPLACE INTO vip_benefits(order_id,user_id,doc) VALUES(?,?,?)')
      .run(o.id, o.userId, json({ optionId, vipLevel, weeklyBenefit, rate, basePrice, benefit, price,
        createdAt: o.createdAt, firstStartedAt: o.firstStartedAt, released: ['cancelled','refunded'].includes(o.status) }))
    onWrite?.(old, o, now)
  }
  function save(orders, actor, now) {
    const previous = new Map(load().map(o => [o.id, o]))
    for (const order of orders) write(previous.get(order.id), order, actor, now)
  }
  return { load, save }
}
