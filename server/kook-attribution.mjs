import { isSpendOrder } from '../src/mock/stats.js'

// 下单与写入身份快照在同一事务。没有绑定的订单也保留空行，后来的绑号不会认领旧消费。
export function captureOrderSource(sql, order) {
  const { kook_id, guild_id } = sql.prepare(`
    SELECT c.kook_id, NULLIF(json_extract(s.doc,'$.kook.guildId'),'') AS guild_id
    FROM settings s LEFT JOIN customer_roster c ON c.user_id=? WHERE s.id=1
  `).get(order.userId) || {}
  sql.prepare('INSERT OR IGNORE INTO kook_order_sources(order_id,kook_id,guild_id) VALUES(?,?,?)')
    .run(order.id, kook_id || null, guild_id || null)
  if (kook_id) resolveOrderSources(sql, order.id)
}

// 升级旧单时只采信下单前已经存在且之后未变更的绑定。名册不保留旧版换绑历史，存疑时不推断。
export function backfillOrderSources(sql) {
  sql.exec(`INSERT OR IGNORE INTO kook_order_sources(order_id,kook_id)
    SELECT o.id, c.kook_id FROM orders o
    LEFT JOIN customer_roster c ON c.user_id=o.user_id AND c.updated_at<=o.created_at`)
  resolveOrderSources(sql)
}

// 邀请数据可能比订单晚到。仅按已留存的 KOOK ID 补全空渠道，永远不按昵称或此刻的名册改写。
export function resolveOrderSources(sql, orderId = null) {
  const pending = sql.prepare(`
    SELECT s.order_id,s.kook_id,s.guild_id,o.created_at
    FROM kook_order_sources s JOIN orders o ON o.id=s.order_id
    WHERE s.url_code IS NULL AND s.kook_id IS NOT NULL ${orderId ? 'AND s.order_id=?' : ''}
  `).all(...(orderId ? [orderId] : []))
  if (!pending.length) return

  const recent = sql.prepare(`
    SELECT m.joined_at,m.url_code,m.left_guild,m.verified,i.guild_id
    FROM kook_invite_members m JOIN kook_invites i ON i.url_code=m.url_code
    WHERE m.user_id=? AND m.joined_at<=? AND (? IS NULL OR i.guild_id=?)
    ORDER BY m.joined_at DESC LIMIT 2`)
  const otherGuild = sql.prepare(`
    SELECT 1 FROM kook_invite_members m JOIN kook_invites i ON i.url_code=m.url_code
    WHERE m.user_id=? AND m.joined_at<=? AND i.guild_id<>? LIMIT 1`)
  const boundary = sql.prepare(`
    SELECT type,source,at FROM kook_member_events
    WHERE guild_id=? AND user_id=? AND ((type='exit' AND at>=?) OR (type='join' AND at>?))
    ORDER BY at,id LIMIT 1`)
  const assign = sql.prepare(`
    UPDATE kook_order_sources SET url_code=?,joined_at=?,guild_id=?
    WHERE order_id=? AND url_code IS NULL`)
  for (const order of pending) {
    const [last, previous] = recent.all(order.kook_id, order.created_at, order.guild_id, order.guild_id)
    if (!last?.verified || (previous && last.joined_at - previous.joined_at <= 1000)) continue
    if (!order.guild_id && otherGuild.get(order.kook_id, order.created_at, last.guild_id)) continue
    // 离开后到下一次渠道明确前不沿用旧链接。若只有“已离开”标记而无离开时间，也不猜。
    const end = boundary.get(last.guild_id, order.kook_id, last.joined_at, last.joined_at + 1000)
    if (end && end.at <= order.created_at) continue
    if (last.left_guild && !(end?.type === 'exit' && end.source === 'event')) continue
    assign.run(last.url_code, last.joined_at, last.guild_id, order.order_id)
  }
}

// 每个服务器、每个 KOOK 账号只标记一次首获、一次最近回流。离开不抹去已确认的首次来源。
export function channelCustomers(sql) {
  const counts = new Map()
  function get(code) {
    if (!counts.has(code)) counts.set(code, { matched: 0, roster: 0, firstCustomers: 0, returningCustomers: 0 })
    return counts.get(code)
  }
  const histories = new Map()
  for (const row of sql.prepare(`
    SELECT i.guild_id,m.url_code,m.user_id,m.joined_at,m.left_guild,m.verified,c.id AS customer
    FROM kook_invite_members m JOIN kook_invites i ON i.url_code=m.url_code
    LEFT JOIN customer_roster c ON c.kook_id=m.user_id
    WHERE m.user_id IS NOT NULL ORDER BY m.joined_at`).iterate()) {
    const key = row.guild_id + '/' + row.user_id
    if (!histories.has(key)) histories.set(key, [])
    histories.get(key).push(row)
  }
  for (const history of histories.values()) {
    const first = history[0], last = history.at(-1)
    if (first.verified && first.customer && (history.length === 1 || history[1].joined_at - first.joined_at > 1000)) {
      get(first.url_code).firstCustomers++
    }
    if (!last.verified || (history.length > 1 && last.joined_at - history.at(-2).joined_at <= 1000)) continue
    const group = get(last.url_code)
    if (last.customer && history.some(row => row.verified && row !== last)) group.returningCustomers++
    if (!last.left_guild) {
      group.matched++
      if (last.customer) group.roster++
    }
  }
  return counts
}

// 订单只按快照中的渠道统计。已取消、未开工、退款完成的订单不贡献金额或消费人数。
export function channelSales(sql) {
  const totals = new Map()
  for (const order of sql.prepare(`
    SELECT s.url_code,o.user_id,o.amount,o.status,o.doc->>'offlineService' AS offlineService,
           o.doc->>'firstStartedAt' AS firstStartedAt
    FROM kook_order_sources s JOIN orders o ON o.id=s.order_id WHERE s.url_code IS NOT NULL`).iterate()) {
    if (!isSpendOrder(order)) continue
    if (!totals.has(order.url_code)) totals.set(order.url_code, { buyers: new Set(), orders: 0, spent: 0 })
    const row = totals.get(order.url_code)
    row.buyers.add(order.user_id)
    row.orders++
    row.spent += order.amount
  }
  return totals
}
