// 会员等级的进度和金额写法：「我的」和 VIP 权益页共用。
import { yuan } from '../utils/format.js'

/** 当前等级到下一等级走了百分之多少；已是最高等级时为 100。 */
export function vipPercent(vip) {
  if (!vip?.nextLevel) return 100
  const start = vip.level ? vip.thresholds[vip.level - 1] : 0
  const span = vip.thresholds[vip.level] - start
  return span > 0 ? Math.max(0, Math.min(100, ((vip.spent - start) / span) * 100)) : 0
}

/** 整数金额不带小数：¥3000；有零头的照常：¥12.50 */
export const wholeYuan = (cents) => yuan(cents).replace(/\.00$/, '')

/** 小家庭现在的情况，一句话。和 H5 商城的说明相同。 */
export function familyNote(family) {
  const count = family.members.length
  const canChoose = family.eligible && family.remaining > 0
  if (family.disabled) return '当前账号无法添加成员。'
  if (!count && !canChoose) return `消费满 ${wholeYuan(family.threshold)} 可指定 2 名打手，确认后不可更换。`
  if (!count) return '首次指定 2 名打手，确认后不可更换。' + (family.limit > 2 ? `当前共有 ${family.limit} 个名额，可分批添加。` : '升级后可追加成员。')
  if (!family.limit) return '原名单已保留，恢复 VIP 后可继续享受对应等级的权益。'
  if (count > family.limit) return `原名单已保留，当前等级的权益仅适用于前 ${family.limit} 名成员。`
  return `已固定 ${count} / ${family.limit} 人，` + (family.remaining ? `还可添加 ${family.remaining} 人。` : '名单已同步给客服。')
}
