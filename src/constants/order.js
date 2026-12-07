// 订单状态。虚拟商品：卡密、固定内容付款即自动交付；人工发货的商品付款后先进「待发货」
export const ORDER_STATUS = {
  PENDING: 'pending', // 待付款
  DELIVERING: 'delivering', // 待发货（人工发货，或卡密不够时转人工）
  COMPLETED: 'completed', // 已完成（已交付）
  REFUNDING: 'refunding', // 退款中（买家已申请，等商家审核）
  CANCELLED: 'cancelled', // 已取消（主动取消或超时）
  REFUNDED: 'refunded', // 已退款
}

export const STATUS_META = {
  pending: { text: '待付款', title: '等待付款', color: '#ff8f1f' },
  delivering: { text: '待发货', title: '等待商家发货', color: '#ff976a' },
  completed: { text: '已完成', title: '交易完成', color: '#07c160' },
  refunding: { text: '退款中', title: '退款审核中', color: '#1989fa' },
  cancelled: { text: '已取消', title: '订单已取消', color: '#969799' },
  refunded: { text: '已退款', title: '已退款', color: '#576b95' },
}

// 商城订单列表的筛选 Tab。「已取消」只出现在「全部」里；「退款售后」= 退款中 + 已退款
export const ORDER_TABS = [
  { key: 'all', title: '全部' },
  { key: 'pending', title: '待付款' },
  { key: 'delivering', title: '待发货' },
  { key: 'completed', title: '已完成' },
  { key: 'aftersale', title: '退款售后' },
]

// 后台订单页签
export const ADMIN_ORDER_TABS = [
  { key: 'all', title: '全部' },
  { key: 'pending', title: '待付款' },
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
  return tab === status
}

// 每个状态下买家能做的操作（页面据此显示按钮；「申请退款」还要看订单上的 canRefund；真正的校验在服务端）
export const STATUS_ACTIONS = {
  pending: ['cancel', 'pay'],
  delivering: ['refund'],
  completed: ['refund', 'rebuy'],
  refunding: ['refundCancel'],
  cancelled: ['rebuy'],
  refunded: ['rebuy'],
}

// 交付方式
export const DELIVER_MODE = { CARD: 'card', FIXED: 'fixed', MANUAL: 'manual' }
export const DELIVER_MODE_TEXT = { card: '卡密', fixed: '固定内容', manual: '人工发货' }

/** 商城上显示的发货标签 */
export const deliverTag = (mode) => (mode === 'manual' ? '人工发货' : '自动发货')

// 买家申请退款时可选的原因
export const REFUND_REASONS = ['买错了 / 不想要了', '兑换码无法使用', '链接打不开或内容不对', '商家迟迟不发货', '其他原因']
