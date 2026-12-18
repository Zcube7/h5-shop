// 打手余额与线下提现流转状态、来源文案。前后端共用。
export const WITHDRAWAL_STATUS = {
  PENDING: 'pending',
  PAID: 'paid',
  REJECTED: 'rejected',
  VOIDED: 'voided',
}

export const WITHDRAWAL_STATUS_TEXT = {
  pending: '待打款',
  paid: '已打款',
  rejected: '已退回',
  voided: '已冲正',
}

export const WITHDRAWAL_SOURCE = {
  BOOSTER: 'booster',
  STAFF: 'staff',
  LEGACY: 'legacy',
}

export const WITHDRAWAL_SOURCE_TEXT = {
  booster: '打手申请',
  staff: '后台登记',
  legacy: '旧系统锁定',
}
