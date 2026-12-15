import { REAL_BACKEND } from '@/config'
import { realFormField } from '@/utils/serviceForm'

export function businessFields(fields = []) {
  return REAL_BACKEND ? fields.filter(realFormField) : fields
}

export function boosterFields(order) {
  const serving = order.status === 'serving' && !order.paused
  const fields = businessFields(order.form).filter((f) => f.visible === 'booster' || (serving && f.visible === 'serving'))
  if (REAL_BACKEND && serving) {
    if (order.gameId) fields.push({ label: '游戏 ID', value: order.gameId, visible: 'serving' })
    if (order.teamCode) fields.push({ label: '组队码', value: order.teamCode, visible: 'serving' })
  }
  return fields
}

export function dispatchableStaff(list = []) {
  return REAL_BACKEND ? list.filter((s) => s.hasLogin) : list
}
