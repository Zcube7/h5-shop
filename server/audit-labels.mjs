// 仅按操作标识显示固定文案，结果由日志状态单独展示。
export const actionLabels = {
  'store.initialized': '初始化店铺',
  'store.restored': '恢复店铺备份',
  'trial.initialized': '初始化内测店铺',
  'admin.recover': '离线重置管理员密码',
  'POST /admin/setup': '创建首位管理员',
  'POST /admin/login': '员工登录',
  'POST /admin/logout': '员工退出登录',
  'POST /admin/me/password': '员工修改密码',
  'POST /admin/audit/unlock': '手动解限或清除计数',

  'POST /auth/register': '买家注册',
  'POST /auth/login': '买家登录',
  'POST /auth/logout': '买家退出登录',
  'POST /auth/password': '买家修改密码',
  'POST /auth/recovery-code': '买家更换恢复码',
  'POST /auth/recover': '买家找回密码',
  'POST /user/profile': '买家修改个人资料',
  'POST /user/vip-family': '确认 VIP 小家庭成员',

  'POST /orders/create': '买家下单',
  'POST /orders/cancel': '买家取消订单',
  'POST /orders/team-code': '买家修改组队码',
  'POST /orders/refund': '买家申请售后',
  'POST /orders/refund-cancel': '买家撤销售后申请',
  'GET /admin/orders/export': '导出订单',
  'POST /admin/orders/cancel': '后台取消订单',
  'POST /admin/orders/team-code': '后台修改组队码',
  'POST /admin/orders/release': '开放抢单报名',
  'POST /admin/orders/hall-size': '调整所需打手人数',
  'POST /admin/orders/dispatch': '派单或改派',
  'POST /admin/orders/withdraw': '撤回派单',
  'POST /admin/orders/start': '开始服务',
  'POST /admin/orders/confirm': '确认服务完成',
  'POST /admin/orders/reject-report': '驳回报单',
  'POST /admin/orders/review': '审核售后申请',
  'POST /admin/orders/remark': '修改订单备注',
  'POST /admin/orders/split': '调整订单类型与分成',

  'POST /admin/me/profile': '打手修改个人资料',
  'POST /admin/me/status': '打手更新接单设置',
  'POST /admin/booster/partner/invite': '发送固排邀请',
  'POST /admin/booster/partner/cancel': '撤回固排邀请',
  'POST /admin/booster/partner/respond': '处理固排邀请',
  'partner.accept': '接受固排邀请',
  'partner.reject': '拒绝固排邀请',
  'POST /admin/booster/partner/unbind': '解除固排关系',
  'POST /admin/booster/hall/apply': '打手报名抢单',
  'POST /admin/booster/hall/withdraw': '打手撤回报名',
  'POST /admin/booster/accept': '打手接单',
  'POST /admin/booster/decline': '打手拒单',
  'POST /admin/booster/give-up': '打手退单',
  'POST /admin/booster/report': '打手报单',

  'POST /admin/staff/save': '保存员工资料',
  'POST /admin/staff/status': '启用或停用员工',
  'POST /admin/staff/reset-password': '设置员工登录密码',
  'POST /admin/staff/booster': '后台保存打手资料',
  'POST /admin/staff/kook': '绑定员工 KOOK 账号',
  'POST /admin/staff/note': '修改员工工号与备注',
  'GET /admin/staff/export': '导出员工名单',
  'staff.export-note': '导出员工名单（含内部备注）',
  'GET /admin/users/export': '导出买家列表',
  'POST /admin/users/status': '调整买家下单权限',
  'POST /admin/users/remark': '修改买家备注',
  'POST /admin/users/perks': '更新会员档案',

  'POST /admin/settings': '修改店铺设置',
  'POST /admin/kook/test': '发送 KOOK 测试卡片',
  'POST /admin/kook/retry': '重试 KOOK 未发出的消息',
  'POST /admin/goods/save': '保存商品',
  'POST /admin/goods/sort': '调整商品排序',
  'POST /admin/goods/status': '商品上架或下架',
  'POST /admin/goods/delete': '删除商品',
  'POST /admin/categories/save': '保存商品分类',
  'POST /admin/categories/move': '调整分类排序',
  'POST /admin/categories/delete': '删除商品分类',
  'POST /admin/banners/save': '保存轮播图',
  'POST /admin/banners/move': '调整轮播图排序',
  'POST /admin/banners/delete': '删除轮播图',
}

// KOOK 卡片按钮执行的业务操作记为「KOOK · 原操作」，便于和网页操作区分。
export const KOOK_PREFIX = 'kook:'
export function labelOf(action) {
  if (action?.startsWith(KOOK_PREFIX)) {
    const base = action.slice(KOOK_PREFIX.length)
    return 'KOOK · ' + (actionLabels[base] || base)
  }
  return actionLabels[action] || action
}
