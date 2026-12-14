// 订单状态。
// 卡密、固定内容：付款即自动交付；人工发货：付款后进「待发货」；
// 陪玩服务：待派单 → 待接单 → 待开始 → 进行中 → 待确认 → 已完成。客服在平台外处理收款。
export const ORDER_STATUS = {
  PENDING: 'pending', // 待付款
  DISPATCHING: 'dispatching', // 服务单等客服派单
  ASSIGNED: 'assigned', // 待接单（已派给打手，等打手接单）
  AWAITING_START: 'awaitingStart', // 已全员接单，等待客服开始服务
  SERVING: 'serving', // 进行中（打手已接单）
  CONFIRMING: 'confirming', // 待确认（打手已报单，等管理员核对）
  DELIVERING: 'delivering', // 待发货（人工发货，或卡密不够时转人工）
  COMPLETED: 'completed', // 已完成（已交付 / 管理员已确认）
  REFUNDING: 'refunding', // 退款中（买家已申请，等审核）
  CANCELLED: 'cancelled', // 已取消（主动取消或超时）
  REFUNDED: 'refunded', // 已退款
}

/** 服务单从派单到确认 */
export const SERVICE_STATUSES = ['dispatching', 'assigned', 'awaitingStart', 'serving', 'confirming']

/** 已派出的单在等待客服开始时同样占接单名额。 */
export const BOOSTER_ACTIVE_STATUSES = ['assigned', 'awaitingStart', 'serving', 'confirming']

/** 计入消费的候选状态。线下陪玩还要校验首次开始时间，售后审核通过后扣回。 */
export const PAID_STATUSES = [...SERVICE_STATUSES, 'delivering', 'completed', 'refunding']

/** 商城「进行中」页签：待发货 + 服务单的四个状态 */
export const ONGOING_STATUSES = ['delivering', ...SERVICE_STATUSES]

// text：后台和打手看到的；buyer：买家看到的（没写就用 text）；title：订单详情顶部的大标题（买家）
export const STATUS_META = {
  pending: { text: '待付款', title: '等待付款', color: '#ff8f1f' },
  dispatching: { text: '待派单', buyer: '安排中', title: '正在为你安排打手', color: '#ff8f1f' },
  assigned: { text: '待接单', buyer: '安排中', title: '打手已安排，等待接单', color: '#ed6a0c' },
  awaitingStart: { text: '待开始', title: '打手已接单，等待客服开始服务', color: '#b45309' },
  serving: { text: '进行中', buyer: '服务中', title: '打手服务中', color: '#1989fa' },
  confirming: { text: '待确认', buyer: '核对中', title: '服务已完成，管理员核对中', color: '#7232dd' },
  delivering: { text: '待发货', title: '等待商家发货', color: '#ff976a' },
  completed: { text: '已完成', title: '交易完成', color: '#07c160' },
  refunding: { text: '退款中', title: '退款审核中', color: '#1989fa' },
  cancelled: { text: '已取消', title: '订单已取消', color: '#969799' },
  refunded: { text: '已退款', title: '已退款', color: '#576b95' },
}

/** 状态文字：买家看 buyer 版本 */
export const statusText = (status, forBuyer = false) => {
  const m = STATUS_META[status]
  if (!m) return status
  return forBuyer ? m.buyer || m.text : m.text
}

// 商城订单列表的筛选 Tab。「已取消」只出现在「全部」里；「进行中」= 待发货 + 服务中的四个状态；「退款售后」= 退款中 + 已退款
export const ORDER_TABS = [
  { key: 'all', title: '全部' },
  { key: 'pending', title: '待付款' },
  { key: 'ongoing', title: '进行中' },
  { key: 'completed', title: '已完成' },
  { key: 'aftersale', title: '退款售后' },
]

// 后台订单页签
export const ADMIN_ORDER_TABS = [
  { key: 'all', title: '全部' },
  { key: 'pending', title: '待付款' },
  { key: 'dispatching', title: '待派单' },
  { key: 'assigned', title: '待接单' },
  { key: 'awaitingStart', title: '待开始' },
  { key: 'serving', title: '进行中' },
  { key: 'confirming', title: '待确认' },
  { key: 'delivering', title: '待发货' },
  { key: 'completed', title: '已完成' },
  { key: 'refunding', title: '退款中' },
  { key: 'refunded', title: '已退款' },
  { key: 'cancelled', title: '已取消' },
]

/** 订单是否属于某个筛选 Tab（商城和后台共用） */
export function tabMatches(tab, status) {
  if (!tab || tab === 'all') return true
  if (tab === 'aftersale') return status === 'refunding' || status === 'refunded'
  if (tab === 'ongoing') return ONGOING_STATUSES.includes(status)
  return tab === status
}

// 每个状态下买家能做的操作（页面据此显示按钮；「申请退款」还要看订单上的 canRefund；真正的校验在服务端）
export const STATUS_ACTIONS = {
  pending: ['cancel', 'pay'],
  dispatching: ['cancel', 'refund'],
  assigned: ['refund'],
  awaitingStart: ['refund'],
  serving: ['refund'],
  confirming: ['refund'],
  delivering: ['refund'],
  completed: ['refund', 'rebuy'],
  refunding: ['refundCancel'],
  cancelled: ['rebuy'],
  refunded: ['rebuy'],
}

// 交付方式
export const DELIVER_MODE = { CARD: 'card', FIXED: 'fixed', MANUAL: 'manual', SERVICE: 'service' }
export const DELIVER_MODE_TEXT = { card: '卡密', fixed: '固定内容', manual: '人工发货', service: '真人服务' }

/** 商城上显示的发货标签 */
export const deliverTag = (mode) => (mode === 'service' ? '真人服务' : mode === 'manual' ? '人工发货' : '自动发货')

// 陪玩服务的计价单位
export const SERVICE_UNITS = ['小时', '局', '星', '单']

/**
 * 下单信息字段的可见档位
 * booster：打手可见（区服、游戏昵称、段位）
 * serving：仅服务中可见（代练用的账号密码，只给接单的打手，订单结束自动清除）
 * staff：仅客服（QQ / 微信等联系方式）
 */
export const FORM_VISIBLE = { BOOSTER: 'booster', SERVING: 'serving', STAFF: 'staff' }
export const FORM_VISIBLE_TEXT = { booster: '打手可见', serving: '开始服务后可见', staff: '仅客服' }
export const FORM_VISIBLE_HINT = {
  booster: '客服和接单的打手能看到',
  serving: '只有接单的打手在服务时能看到，订单结束后自动清除',
  staff: '只有客服能看到',
}

// 买家申请退款时可选的原因
export const REFUND_REASONS = ['买错了 / 不想要了', '等太久了，不想要了', '服务不满意', '兑换码无法使用', '链接打不开或内容不对', '商家迟迟不发货', '其他原因']
export const SERVICE_REFUND_REASONS = ['买错了 / 不想要了', '等待时间过长', '服务不满意', '服务未按约定完成', '其他原因']

// 等待时长提醒：待派单 / 待接单 / 待确认 超过 30 分钟标黄，超过 2 小时标红（进行中只显示用时，不标色）
export const WAIT_WARN_MS = 30 * 60 * 1000
export const WAIT_DANGER_MS = 2 * 60 * 60 * 1000
export const WAIT_WATCHED = ['dispatching', 'assigned', 'confirming']
