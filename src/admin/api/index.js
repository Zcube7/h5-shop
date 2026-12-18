// 后台接口（路径都会加上 /admin 前缀）。字段说明见 src/mock/admin.js。
import { get, post } from './request'

export const authApi = {
  setupStatus: () => get('/setup'),
  setup: ({ username, name, password, confirmPassword }) => post('/setup', { username, name, password, confirmPassword }),
  login: (username, password) => post('/login', { username, password }),
  logout: () => post('/logout', {}, { silent: true }),
  me: (opts) => get('/me', undefined, opts),
  changePassword: (oldPassword, newPassword) => post('/me/password', { oldPassword, newPassword }),
  saveProfile: (data) => post('/me/profile', data),
  /** 打手：接单中 / 休息 */
  setStatus: (data) => post('/me/status', data),
}

export const auditApi = {
  list: (query) => get('/audit', query, { silent: true }),
  unlock: ({ realm, username, version }) => post('/audit/unlock', { realm, username, version }),
}

// ===== 陪玩服务：派单台、打手工作台、员工 =====
export const workApi = {
  release: (orderId, size, expectedAmount, version) => post('/orders/release', { orderId, size, expectedAmount, version }),
  start: (orderId, expectedAssignment, version) => post('/orders/start', { orderId, expectedAssignment, version }),
  setHallSize: (orderId, size, version) => post('/orders/hall-size', { orderId, size, version }),
  /** 客服派单台 { counts, columns, boosters }；mine = 只看我负责的 */
  csBoard: (mine) => get('/workbench/cs', { mine }, { silent: true }),
  /** 派单 / 改派 */
  dispatch: (orderId, boosterIds, note, expectedAssignment, version) => post('/orders/dispatch', { orderId, boosterIds, note, expectedAssignment, version }),
  withdraw: (orderId, reason, version) => post('/orders/withdraw', { orderId, reason, version }),
  confirm: (orderId, version) => post('/orders/confirm', { orderId, version }),
  rejectReport: (orderId, reason, version) => post('/orders/reject-report', { orderId, reason, version }),
  /** 管理员改订单类型和分成比例 */
  split: (orderId, orderType, ratio, version) => post('/orders/split', { orderId, orderType, ratio, version }),
}

export const partnerApi = {
  get: () => get('/booster/partner', undefined, { silent: true }),
  invite: (boosterId) => post('/booster/partner/invite', { boosterId }),
  respond: (boosterId, accept) => post('/booster/partner/respond', { boosterId, accept }),
  cancel: (boosterId) => post('/booster/partner/cancel', { boosterId }),
  unbind: (boosterId) => post('/booster/partner/unbind', { boosterId }),
}

export const boosterApi = {
  hall: (orderId) => get('/booster/hall', { orderId }, { silent: true }),
  apply: (orderId, mode, partnerId, version) => post('/booster/hall/apply', { orderId, mode, partnerId, version }),
  withdrawApplication: (orderId, version) => post('/booster/hall/withdraw', { orderId, version }),
  workbench: () => get('/booster/workbench', undefined, { silent: true }),
  /** month：'YYYY-MM' */
  orders: (month) => get('/booster/orders', { month }),
  detail: (id) => get('/booster/order', { id }),
  accept: (orderId, version) => post('/booster/accept', { orderId, version }),
  decline: (orderId, reason, version) => post('/booster/decline', { orderId, reason, version }),
  /** images：data URL 数组 */
  report: (orderId, text, images, version) => post('/booster/report', { orderId, text, images, version }),
  giveUp: (orderId, reason, version) => post('/booster/give-up', { orderId, reason, version }),
  withdrawals: () => get('/booster/withdrawals'),
  applyWithdrawal: (amount, payeeInfo) => post('/booster/withdrawals/apply', { amount, payeeInfo }),
}

export const withdrawalsApi = {
  pendingCount: () => get('/withdrawals/pending-count', undefined, { silent: true }),
  overview: (role = '') => get('/withdrawals/overview', role ? { role } : undefined),
  list: (q) => get('/withdrawals/list', q),
  balances: (q) => get('/withdrawals/balances', q),
  exportCsv: (q) => get('/withdrawals/export', q),
  pay: (id, note = '') => post('/withdrawals/pay', { id, note }),
  reject: (id, reason) => post('/withdrawals/reject', { id, reason }),
  record: ({ staffId, amount, payeeInfo = '', note = '' }) => post('/withdrawals/record', { staffId, amount, payeeInfo, note }),
  void: (id, reason) => post('/withdrawals/void', { id, reason }),
}

export const staffApi = {
  /** 管理员拿到全部员工 + 近 30 天业绩；客服只拿到启用的打手 */
  /** 筛选（可选）：{ role, status, kook: bound|unbound, game, online: on|off, vacancy: 1, rank, keyword } */
  list: (q) => get('/staff/list', q),
  /** 仅管理员：按当前筛选导出；withNote = '1' 时包含内部备注 */
  exportCsv: (q) => get('/staff/export', q),
  /** 仅管理员：工号和内部备注 */
  setNote: (id, employeeNo, internalNote) => post('/staff/note', { id, employeeNo, internalNote }),
  games: () => get('/games'),
  save: (data) => post('/staff/save', data),
  saveBooster: (profile) => post('/staff/booster', profile),
  setPassword: (id, password) => post('/staff/reset-password', { id, password }),
  setStatus: (id, status) => post('/staff/status', { id, status }),
  /** 仅管理员：绑定或解除 KOOK 账号，kookId 传空字符串即解除 */
  setKook: (id, kookId) => post('/staff/kook', { id, kookId }),
}

/** days：7 或 30 */
export const getDashboard = (days = 7) => get('/dashboard', { days })

export const goodsApi = {
  config: () => get('/goods/config'),
  /** { keyword, categoryId, status: on|off|soldout, mode: service|card|fixed|manual, orderBy, order, page, size } */
  list: (q) => get('/goods/list', q),
  detail: (id, opts) => get('/goods/detail', { id }, opts),
  /** 不带 id = 新增 */
  save: (data) => post('/goods/save', data),
  setSort: (id, sort) => post('/goods/sort', { id, sort }),
  setStatus: (ids, status) => post('/goods/status', { ids, status }),
  remove: (ids) => post('/goods/delete', { ids }),
}

export const cardsApi = {
  /** { goodsId, status, keyword, page, size } → { goods, stats, list, total, ... } */
  list: (q) => get('/cards/list', q),
  preview: (goodsId, text, sep) => post('/cards/preview', { goodsId, text, sep }),
  import: (goodsId, text, sep) => post('/cards/import', { goodsId, text, sep }),
  generate: (goodsId, count = 20) => post('/cards/generate', { goodsId, count }),
  void: (ids) => post('/cards/void', { ids }),
  remove: (ids) => post('/cards/delete', { ids }),
  /** → { filename, text } */
  export: (goodsId, status = 'unused') => get('/cards/export', { goodsId, status }),
}

export const categoriesApi = {
  list: () => get('/categories'),
  save: (data) => post('/categories/save', data),
  move: (id, dir) => post('/categories/move', { id, dir }),
  remove: (id) => post('/categories/delete', { id }),
}

export const bannersApi = {
  list: () => get('/banners'),
  save: (data) => post('/banners/save', data),
  move: (id, dir) => post('/banners/move', { id, dir }),
  remove: (id) => post('/banners/delete', { id }),
}

export const ordersApi = {
  /** { status, keyword, buyer, userId, csId, boosterId, from, to, page, size } */
  list: (q) => get('/orders/list', q),
  /** 与列表相同的筛选条件（状态除外） */
  counts: (q) => get('/orders/counts', q, { silent: true }),
  /** 「派单人」「打手」下拉选项 */
  filterOptions: () => get('/orders/filter-options'),
  detail: (id) => get('/orders/detail', { id }),
  teamCode: (orderId, teamCode, version) => post('/orders/team-code', { orderId, teamCode, version }),
  export: (q) => get('/orders/export', q),
  cancel: (orderId, reason, version) => post('/orders/cancel', { orderId, reason, version }),
  /** groups：[{ fields: [{ label, value }] }]；fromStock = true 时从卡密库存发 */
  deliver: (orderId, payload, version) => post('/orders/deliver', { orderId, ...payload, version }),
  refund: (orderId, reason, version) => post('/orders/refund', { orderId, reason, version }),
  review: (orderId, approve, reason, version) => post('/orders/review', { orderId, approve, reason, version }),
  /** 客服代顾客登记售后（服务开始过的陪玩单），之后照常审核 */
  aftersale: (orderId, reason, version) => post('/orders/aftersale', { orderId, reason, version }),
  remark: (orderId, remark, version) => post('/orders/remark', { orderId, remark, version }),
}

export const familiesApi = {
  list: ({ keyword, page, size }) => get('/families', { keyword, page, size }),
}

export const usersApi = {
  overview: () => get('/users/overview'),
  /** { keyword, vip, active, status, joinedFrom, joinedTo, birthday: this|next|01~12, hasPhone: yes|no, orderBy, order, page, size } */
  list: (q) => get('/users/list', q),
  detail: (id) => get('/users/detail', { id }),
  perks: (id) => get('/users/perks', { id }),
  savePerks: ({ id, birthday, familyIds }) => post('/users/perks', { id, birthday, familyIds }),
  export: (q) => get('/users/export', q),
  setStatus: (id, status) => post('/users/status', { id, status }),
  remark: (id, remark) => post('/users/remark', { id, remark }),
}

/** 顾客档案（仅管理员） */
export const customersApi = {
  /** { keyword, kind: vip|regular, level, linked: yes|no, page, size } */
  list: (q) => get('/customers/list', q),
  /** 不带 id = 新增：{ id, kookName, kookTag, vipFloor, note } */
  save: (data) => post('/customers/save', data),
  /** 仅可将空档案并入已注册的顾客 */
  link: ({ id, userId: fromUserId, updatedAt }, userId) => post('/customers/link', { id, userId, fromUserId, updatedAt }),
  remove: ({ id, userId, updatedAt }) => post('/customers/delete', { id, userId, updatedAt }),
  activation: (id, kookId) => post('/customers/activation', { id, kookId }),
}

export const settingsApi = {
  get: () => get('/settings'),
  save: (patch) => post('/settings', patch),
  /** 假数据模式：恢复全部初始演示数据 */
  reset: () => post('/dev/reset'),
}

// 客服代客下单：在名册里找顾客 → 选商品报价 → 提交（订单记在顾客的买家账号下，没有就自动建代管账号）
export const assistedApi = {
  customers: (keyword) => get('/assisted/customers', { keyword }, { silent: true }),
  goods: () => get('/assisted/goods'),
  quote: (goodsId, customerId, userId) => get('/assisted/quote', { goodsId, customerId, userId }),
  create: (data, opts) => post('/orders/create', data, opts),
}

/** 仅真实版管理员：KOOK 机器人和频道管理 */
export const kookApi = {
  status: () => get('/kook/status'),
  /** KOOK 看板：days = 7 / 30 / 90 */
  dashboard: (days = 30) => get('/kook/dashboard', { days }),
  refreshDashboard: (days = 30) => post('/kook/dashboard/refresh', { days }),
  /** 推广渠道：每个来源一条专属邀请链接 */
  invites: () => get('/kook/invites'),
  inviteDiscover: (force = false) => get('/kook/invites/discover', force ? { force: 1 } : {}),
  inviteCreate: (data) => post('/kook/invites/create', data),
  inviteImport: (data) => post('/kook/invites/import', data),
  inviteUpdate: (data) => post('/kook/invites/update', data),
  inviteStop: (urlCode) => post('/kook/invites/stop', { urlCode }),
  inviteRefresh: () => post('/kook/invites/refresh'),
  test: () => post('/kook/test'),
  publishWorkbench: (channelId, replace = false) => post('/kook/workbench', { channelId, replace }),
  testWelcome: (userId = '', channel = false) => post('/kook/welcome/test', { userId, channel }),
  /** 新人欢迎私信记录：{ status?, page, pageSize } → { total, counts, items } */
  welcomeRecords: ({ status = '', page = 1, pageSize = 20 } = {}) => get('/kook/welcome/records', { ...(status ? { status } : {}), page, pageSize }),
  uploadAsset: (dataUrl) => post('/kook/asset', { dataUrl }),
  emojis: (guildId = '') => get('/kook/emojis', guildId ? { guildId } : undefined, { silent: true }),
  channels: ({ guildId = '', channelIds = [] } = {}) => get('/kook/channels', {
    ...(guildId ? { guildId } : {}),
    ...(channelIds.length ? { channelIds: channelIds.join(',') } : {}),
  }, { silent: true }),
  vipRoles: (guildId = '', opts = { silent: true }) => get('/kook/vip-roles', guildId ? { guildId } : undefined, opts),
  channelMembers: (channelId, kind = '', refresh = false) => get('/kook/channel/members', {
    channelId,
    ...(kind ? { kind } : {}),
    ...(refresh ? { refresh: '1' } : {}),
  }),
  updateChannelUser: (data) => post('/kook/channel/user', data),
  roles: (guildId = '') => get('/kook/roles', guildId ? { guildId } : undefined, { silent: true }),
  roleSyncRecords: ({ status = '', kind = '', page = 1, pageSize = 20 } = {}) => get('/kook/role-sync/records', {
    ...(status ? { status } : {}),
    ...(kind ? { kind } : {}),
    page,
    pageSize,
  }),
  testRoleCard: (kind = 'vip', userId = '') => post('/kook/role-sync/test', { kind, userId }),
  retry: () => post('/kook/retry'),
  /** 成员同步：开始读取（guildId 可选）→ 轮询 members() → apply({ fetchedAt, bind, customers }) */
  fetchMembers: (guildId) => post('/kook/members/fetch', { guildId }),
  members: () => get('/kook/members', undefined, { silent: true }),
  applyMembers: (data) => post('/kook/members/apply', data),
}
