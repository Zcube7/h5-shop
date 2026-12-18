// 打手工作台始终在机器人与本人之间的私信中。卡片只用 KOOK 返回的原消息编号更新。
import { ApiError } from '../src/api/errors.js'
import { fail } from '../src/mock/util.js'
import { claimKookEvent, kookStaff } from './kook-actions.mjs'
import { retiredWorkbench, workbenchCard } from './kook-cards.mjs'

const ISSUE = '/admin/booster/kook-workbench'
const VALID_ID = /^[\w-]{1,64}$/
const USER_ID = /^\d{1,20}$/
const SHIFTS = ['on', 'break', 'off']
const VIEWS = new Set([...SHIFTS, 'home', 'orders', 'today', 'month', 'partner'])

export function createWorkbench({ db, api, call, now = Date.now, log = console }) {
  const pending = new Map()
  const recent = new Map()
  let closed = false

  // 领取、查询、收起与上下班各自限流，都不占派单频道的按钮次数。
  function attempts(userId, kind, max) {
    const key = userId + ':' + kind
    const t = now()
    const times = (recent.get(key) || []).filter(at => at > t - 60000)
    if (times.length > max) return max + 2
    times.push(t)
    recent.set(key, times)
    return times.length
  }

  // 按人串行，避免先点收入再收起时，较慢的旧响应覆盖新卡片。
  function run(userId, task) {
    const previous = pending.get(userId) || Promise.resolve()
    const result = previous.catch(() => {}).then(() => {
      if (closed) fail(503, '工作台暂不可用')
      return task()
    })
    pending.set(userId, result)
    return result.finally(() => {
      if (pending.get(userId) === result) pending.delete(userId)
    })
  }

  function owner(userId, staffId, msgId) {
    const st = kookStaff(db, userId)
    if (st.role !== 'booster' || st.id !== staffId) fail(403, '工作台仅限绑定的打手本人使用')
    if (msgId && (st.kookWorkbench?.userId !== userId || st.kookWorkbench?.msgId !== msgId)) {
      fail(403, '这张工作台卡片已失效')
    }
    return st
  }

  function render(subject, view) {
    const get = path => api('GET', path, {}, { subject }).data
    const board = get('/admin/booster/workbench')
    const pair = view === 'partner' ? get('/admin/booster/partner') : null
    return workbenchCard(db.load('settings').shopName, board, view, pair)
  }

  // 网页和私信命令共用同一条仅打手可用的路由，接收者只取自登录或绑定身份。
  function issue(me) {
    const { kookId: userId, id } = me
    if (!USER_ID.test(userId || '')) fail(409, '请联系管理员绑定你的 KOOK 账号')
    if (me.role !== 'booster') fail(403, '工作台仅限打手本人使用')
    if (attempts(userId, 'issue', 3) > 3) fail(429, '工作台领取太频繁，请稍后再试')
    return { __async: () => run(userId, async () => {
      const subject = () => owner(userId, id)
      const content = render(subject, 'home')
      let msgId
      try {
        const data = await call('/direct-message/create', { target_id: userId, type: 10, content })
        msgId = String(data?.msg_id ?? '')
      } catch (error) {
        if (error.retryAt) fail(429, 'KOOK 正在限流，请稍后再试')
        fail(502, '工作台发送失败，请检查 KOOK 私信设置或稍后重试')
      }
      if (!VALID_ID.test(msgId)) fail(502, 'KOOK 未返回工作台消息编号，请重新领取')
      if (closed) fail(503, '工作台暂不可用')
      // 等待网络期间可能已解绑或停用，只在身份仍有效时替换旧卡。员工 extra 不对外返回。
      const previous = db.transaction(() => {
        const st = subject()
        const old = st.kookWorkbench
        st.kookWorkbench = { userId, msgId }
        db.save('staff', [st])
        return old
      })
      // 旧卡可能正显示收入。尽量收起旧明细，失败也不影响新卡或恢复旧卡权限。
      if (previous?.userId === userId && previous.msgId !== msgId && VALID_ID.test(previous.msgId)) {
        await call('/direct-message/update', { msg_id: previous.msgId, content: retiredWorkbench })
          .catch(() => log.warn('KOOK 旧工作台未能收起'))
      }
      return { sent: true }
    }) }
  }

  async function onCommand(userId, eventId) {
    if (closed || !USER_ID.test(userId) || !VALID_ID.test(eventId)) return
    const subject = () => kookStaff(db, userId)
    try {
      if (subject().role !== 'booster' || !claimKookEvent(db, eventId, now())) return
      const result = api('POST', ISSUE, {}, { subject, via: 'kook' })
      await result.after()
    } catch (error) {
      // 不给未授权的私信发件人提供员工或绑定信息，不记录私信正文和卡片内容。
      if (!(error instanceof ApiError) || error.code >= 500) log.warn('KOOK 私信工作台领取失败')
    }
  }

  async function click({ userId, msgId, value }) {
    const view = value.slice('desk:'.length)
    if (closed || !VIEWS.has(view)) return
    try {
      const staffId = kookStaff(db, userId).id
      const subject = () => owner(userId, staffId, msgId)
      subject()
      const shift = SHIFTS.includes(view)
      const count = attempts(userId, shift ? 'shift' : view === 'home' ? 'home' : 'query', 10)
      if (count > 10) {
        if (count === 11) await call('/direct-message/create', {
          type: 1, target_id: userId, content: '操作太频繁，本次未执行，请稍后再试或使用网页「我的接单」。',
        })
        return
      }
      // 状态立即提交，不因上一次私信尚未送达而延迟下班。队列仅控制卡片刷新顺序。
      if (shift) api('POST', '/admin/me/status', { shift: view }, { subject, via: 'kook' })
      await run(userId, async () => {
        const content = render(subject, view)
        try {
          await call('/direct-message/update', { msg_id: msgId, content })
        } catch (error) {
          log.warn('KOOK 工作台更新失败')
          if (closed || error.retryAt) return
          subject()
          // 状态写入发生在刷新之前，更新失败不重复执行或回滚，也不在频道回复。
          await call('/direct-message/create', {
            type: 1, target_id: userId,
            content: (shift ? '接单状态已保存。' : '') + '卡片刷新失败，请私信「工作台」重新领取。',
          })
        }
      })
    } catch (error) {
      if (!(error instanceof ApiError)) log.warn('KOOK 工作台操作失败')
    }
  }

  return { issue, onCommand, click, close() { closed = true } }
}
