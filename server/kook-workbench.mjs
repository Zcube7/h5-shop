// 管理员发布频道共用卡片。设置只保留频道、消息编号、发布时间和置顶结果。
import { kookSettings } from '../src/mock/seed.js'
import { fail } from '../src/mock/util.js'
import { workbenchCard } from './kook-cards.mjs'

const validMsgId = id => typeof id === 'string' && /^[\w-]{1,64}$/.test(id)

export function workbenchStatus(k) {
  const card = k.workbench
  if (!card || card.channelId !== k.boosterChannelId || !validMsgId(card.msgId)) return null
  return { channelId: card.channelId, publishedAt: card.publishedAt, pinned: !!card.pinned }
}

export function createWorkbenchPublisher({ db, call, now, isClosed }) {
  let publishing = false

  function check(channelId) {
    if (isClosed()) fail(503, '机器人正在停止')
    const settings = db.load('settings')
    const k = kookSettings(settings)
    if (!k.enabled) fail(409, '请先开启并保存派单通知')
    if (!/^[1-9]\d{0,19}$/.test(channelId) || channelId !== k.boosterChannelId) {
      fail(409, '请先保存打手频道，刷新后再发布工作台')
    }
    return { settings, k }
  }

  return function publish({ channelId, replace = false }) {
    if (typeof replace !== 'boolean') fail(400, '请选择更新或补发工作台')
    const { settings, k } = check(channelId)
    if (publishing) fail(409, '工作台正在发布，请稍后查看')
    const previous = workbenchStatus(k) ? k.workbench : null
    const created = !previous || replace
    const content = workbenchCard(settings.shopName)

    // 网络请求全部在事务提交后进行，重启或保存其他设置不会重复发卡。
    return { __async: async () => {
      publishing = true
      try {
        let msgId = previous?.msgId
        try {
          if (created) {
            const sent = await call('/message/create', { type: 10, target_id: channelId, content })
            msgId = sent?.msg_id
          } else {
            await call('/message/update', { msg_id: msgId, content })
          }
        } catch (error) {
          if (error.retryAt) fail(429, 'KOOK 正在限流，请稍后再试')
          fail(502, created ? '发布失败，请检查打手频道和机器人发言权限' : '更新失败，请检查机器人权限。原卡已删除时可选择补发')
        }
        if (!validMsgId(msgId)) fail(502, 'KOOK 未返回有效消息编号，请检查频道中的卡片')

        // 先记录卡片，再尝试置顶。没有管理消息权限时卡片仍然可用。
        const card = { channelId, msgId, publishedAt: now(), pinned: !created && previous.pinned }
        const save = () => db.transaction(() => {
          const latest = check(channelId)
          db.save('settings', { ...latest.settings, kook: { ...latest.k, workbench: card } })
        })
        save()
        if (!card.pinned) {
          card.pinned = await call('/message/pin', { target_id: channelId, msg_id: msgId }).then(() => true, () => false)
          if (card.pinned) save()
        }
        return { channelId, publishedAt: card.publishedAt, pinned: card.pinned, created }
      } finally {
        publishing = false
      }
    } }
  }
}
