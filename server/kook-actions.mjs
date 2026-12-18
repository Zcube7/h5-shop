// KOOK 卡片按钮。按钮值只表示意图，身份按绑定的 KOOK 账号识别，所有业务条件交给与网页相同的接口重新校验。
import { ApiError } from '../src/api/errors.js'
import { kookSettings } from '../src/mock/seed.js'
import { fail } from '../src/mock/util.js'
import { DECLINE_REASONS, workbenchSummary } from './kook-cards.mjs'

const ROLE_TEXT = { admin: '管理员', cs: '客服', booster: '打手' }
const RATE_LIMIT = 10
const RATE_WINDOW = 60000
const CLICK_TTL = 7 * 24 * 3600e3
const SHIFTS = { on: '已开始接单，当前接单中', break: '已切换为暂时休息', off: '已下班' }
const QUERIES = new Set(['orders', 'today', 'month', 'partner'])

// 每种按钮对应的接口、参数和成功提示。
const ACTIONS = {
  apply: { path: '/admin/booster/hall/apply', data: (id) => ({ orderId: id, mode: 'solo' }), ok: '报名成功，客服确认人选后会派单给你' },
  pair: { path: '/admin/booster/hall/apply', data: (id, me, ctx) => ({ orderId: id, mode: 'pair', partnerId: ctx.partnerOf(me.id) }), ok: '已和固排搭档组队报名' },
  withdraw: { path: '/admin/booster/hall/withdraw', data: (id) => ({ orderId: id }), ok: '已撤回报名' },
  accept: { path: '/admin/booster/accept', data: (id) => ({ orderId: id }), ok: '已接单' },
  decline: {
    path: '/admin/booster/decline',
    data: (id, me, ctx, [reason]) => ({ orderId: id, reason: DECLINE_REASONS[Number(reason)] ?? fail(400, '请选择拒单原因') }),
    ok: '已拒单，订单退回客服重新安排',
  },
  release: {
    path: '/admin/orders/release',
    data: (id, me, ctx, [size, amount]) => ({ orderId: id, size: Number(size), expectedAmount: Number(amount) }),
    ok: (data) => `已开放 ${data.size} 人报名`,
  },
}
// 卡片类型与可用按钮一一对应，旧卡片上的按钮不能用于其他类型的操作。
const CARD_ACTIONS = { created: ['release'], released: ['apply', 'pair', 'withdraw'], dispatched: ['accept', 'decline'] }
const channelOf = (kind, k) => (kind === 'created' ? k.csChannelId : k.boosterChannelId)

export function createClickHandler({ db, api, reply, testCards, now = Date.now, log = console }) {
  const { sql } = db
  const recent = new Map()

  function limited(userId, kind = 'order') {
    const t = now()
    const key = kind + ':' + userId
    const list = (recent.get(key) || []).filter((at) => at > t - RATE_WINDOW)
    if (list.length >= RATE_LIMIT) return true
    recent.set(key, [...list, t])
    return false
  }

  const findStaff = (kookId) => db.load('staff').find((s) => s.kookId === kookId)
  const partnerOf = (id) => {
    const link = db.load('partners').find((p) => p.accepted && (p.from === id || p.to === id))
    return link ? (link.from === id ? link.to : link.from) : ''
  }

  // 在业务事务内重新读取员工，停用、未开通登录或需要改密的账号一律不能操作。
  const subject = (kookId) => () => {
    const st = findStaff(kookId)
    if (!st) fail(403, '你的 KOOK 账号还没有绑定店铺员工，请联系管理员')
    if (st.status !== 'active') fail(403, '你的员工账号已停用')
    if (!st.passwordHash) fail(403, '你的员工账号还没有开通后台登录，请联系管理员')
    if (st.mustChangePassword) fail(403, '请先登录后台修改临时密码，再使用 KOOK 按钮')
    return st
  }

  // 共享卡片只表示操作意图。身份始终取点击人，所有结果（包括失败）都走同一条临时回复。
  function workbench(k, msgId, userId, target, view) {
    const channel = k.boosterChannelId
    const card = k.workbench
    // 部分频道按钮回调的外层 channel_type 也是 PERSON，且内层 target_id 可能为空。
    if (!channel || !card || card.channelId !== channel || card.msgId !== msgId || (target && target !== channel)) return
    const shift = Object.hasOwn(SHIFTS, view)
    if (!shift && !QUERIES.has(view)) return
    const respond = text => reply(channel, userId, text)
    if (!k.enabled) return respond('店铺已关闭 KOOK 通知，请打开网页处理')
    if (limited(userId, shift ? 'shift' : 'query')) return respond('操作太频繁，请稍后再试')
    const meta = { subject: subject(userId), via: 'kook' }
    try {
      if (shift) {
        api('POST', '/admin/me/status', { shift: view }, meta)
        return respond('操作成功 · ' + SHIFTS[view])
      }
      const path = view === 'partner' ? '/admin/booster/partner' : '/admin/booster/workbench'
      const { data } = api('GET', path, {}, meta)
      return respond(workbenchSummary(view, data))
    } catch (error) {
      if (!(error instanceof ApiError)) log.error('KOOK 工作台操作失败')
      return respond(error instanceof ApiError ? error.message : '操作未成功，请稍后重试或打开网页处理')
    }
  }

  return async function onClick(event) {
    const body = event?.extra?.body || {}
    const eventId = String(event?.msg_id ?? '')
    const msgId = String(body.msg_id ?? '')
    const userId = String(body.user_id ?? '')
    const value = String(body.value ?? '')
    // 丢弃的点击只记录原因和字段结构，不记录昵称、头像等资料，便于对照 KOOK 实际格式排查。
    const ignore = (reason) => log.warn('忽略 KOOK 按钮点击：' + reason, JSON.stringify({
      event: Object.keys(event || {}), extra: Object.keys(event?.extra || {}), body: Object.keys(body),
      eventId, msgId, userId, value: value.slice(0, 80),
    }))
    if (!/^[\w-]{1,64}$/.test(eventId) || !/^[\w-]{1,64}$/.test(msgId) || !/^\d{1,20}$/.test(userId)) return ignore('编号格式不符')
    if (!/^[a-z]{1,16}(:[\w-]{1,32}){1,3}$/.test(value)) return ignore('按钮值格式不符')

    // 同一个事件只处理一次。保留 7 天，足够覆盖断线重连后的重复送达。
    const fresh = db.transaction(() => {
      sql.prepare('DELETE FROM kook_clicks WHERE at<?').run(now() - CLICK_TTL)
      return sql.prepare('INSERT OR IGNORE INTO kook_clicks VALUES(?,?)').run(eventId, now()).changes === 1
    })
    if (!fresh) return

    const k = kookSettings(db.load('settings'))
    if (value.startsWith('desk:')) {
      if (!/^[1-9]\d{0,19}$/.test(userId)) return
      return workbench(k, msgId, userId, String(body.target_id ?? ''), value.slice('desk:'.length))
    }

    const [action, orderId, ...extra] = value.split(':')
    // 测试卡片：只回复点击人绑定的员工，不执行任何业务操作。
    if (action === 'ping') {
      const channel = testCards.get(msgId)
      if (!channel || orderId !== 'test') return ignore('不是本次运行发出的测试卡片')
      const st = findStaff(userId)
      return reply(channel, userId, st
        ? `机器人在线。你的 KOOK 账号绑定的员工是「${st.name}」（${ROLE_TEXT[st.role] || st.role}）`
        : '机器人在线，但你的 KOOK 账号还没有绑定店铺员工。请把你的 KOOK 用户 ID 发给管理员绑定。')
    }

    // 只接受本店记录过的卡片，并且卡片仍在当前配置的频道里。
    const card = sql.prepare('SELECT order_id,kind,channel_id FROM kook_cards WHERE msg_id=?').get(msgId)
    if (!card || card.order_id !== orderId || !CARD_ACTIONS[card.kind]?.includes(action)) return ignore('不是本店记录的卡片或按钮')
    const channel = card.channel_id

    if (limited(userId)) return reply(channel, userId, '操作太频繁，请稍后再试')
    // 通知关闭或频道已更换时卡片按钮停用。告诉点击的人，免得只看到 KOOK 的“操作成功”。
    if (!k.enabled) return reply(channel, userId, '店铺已关闭 KOOK 通知，卡片按钮暂不可用，请打开网页处理')
    if (channel !== channelOf(card.kind, k)) return reply(channel, userId, '这张卡片所在的频道已不再使用，请打开网页处理')
    const spec = ACTIONS[action]
    try {
      const me = subject(userId)()
      const data = spec.data(orderId, me, { partnerOf }, extra)
      if (action === 'pair' && !data.partnerId) fail(409, '你还没有固排搭档，请先在后台邀请')
      api('POST', spec.path, data, { subject: subject(userId), key: 'kook-' + eventId, via: 'kook' })
      return reply(channel, userId, typeof spec.ok === 'function' ? spec.ok(data) : spec.ok)
    } catch (error) {
      if (!(error instanceof ApiError)) log.error('KOOK 按钮操作失败', error.message)
      return reply(channel, userId, error instanceof ApiError ? error.message : '操作未成功，请稍后重试或打开网页处理')
    }
  }
}
