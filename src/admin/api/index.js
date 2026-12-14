// 后台接口（路径都会加上 /admin 前缀）。字段说明见 src/mock/admin.js。
import { get, post } from './request'

export const authApi = {
  login: (username, password) => post('/login', { username, password }),
  logout: () => post('/logout', {}, { silent: true }),
  me: () => get('/me'),
  saveProfile: (data) => post('/me/profile', data),
  /** 打手：接单中 / 休息 */
  setStatus: (data) => post('/me/status', data),
}

// ===== 陪玩服务：派单台、打手工作台、员工 =====
export const workApi = {
  release: (orderId, size, expectedAmount) => post('/orders/release', { orderId, size, expectedAmount }),
  start: (orderId, expectedAssignment) => post('/orders/start', { orderId, expectedAssignment }),
  setHallSize: (orderId, size) => post('/orders/hall-size', { orderId, size }),
  /** 客服派单台 { counts, columns, boosters }；mine = 只看我负责的 */
  csBoard: (mine) => get('/workbench/cs', { mine }, { silent: true }),
  /** 派单 / 改派 */
  dispatch: (orderId, boosterIds, note, expectedAssignment) => post('/orders/dispatch', { orderId, boosterIds, note, expectedAssignment }),
  withdraw: (orderId, reason) => post('/orders/withdraw', { orderId, reason }),
  confirm: (orderId) => post('/orders/confirm', { orderId }),
  rejectReport: (orderId, reason) => post('/orders/reject-report', { orderId, reason }),
  /** 管理员改订单类型和分成比例 */
  split: (orderId, orderType, ratio) => post('/orders/split', { orderId, orderType, ratio }),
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
  apply: (orderId, mode, partnerId) => post('/booster/hall/apply', { orderId, mode, partnerId }),
  withdrawApplication: (orderId) => post('/booster/hall/withdraw', { orderId }),
  workbench: () => get('/booster/workbench', undefined, { silent: true }),
  /** month：'YYYY-MM' */
  orders: (month) => get('/booster/orders', { month }),
  detail: (id) => get('/booster/order', { id }),
  accept: (orderId) => post('/booster/accept', { orderId }),
  decline: (orderId, reason) => post('/booster/decline', { orderId, reason }),
  /** images：data URL 数组 */
  report: (orderId, text, images) => post('/booster/report', { orderId, text, images }),
  giveUp: (orderId, reason) => post('/booster/give-up', { orderId, reason }),
}

export const staffApi = {
  /** 管理员拿到全部员工 + 近 30 天业绩；客服只拿到启用的打手 */
  list: () => get('/staff/list'),
  games: () => get('/games'),
  saveBooster: (profile) => post('/staff/booster', profile),
  setPassword: (id, password) => post('/staff/reset-password', { id, password }),
  setStatus: (id, status) => post('/staff/status', { id, status }),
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
  /** { status, keyword, buyer, userId, from, to, page, size } */
  list: (q) => get('/orders/list', q),
  counts: () => get('/orders/counts', undefined, { silent: true }),
  detail: (id) => get('/orders/detail', { id }),
  export: (q) => get('/orders/export', q),
  cancel: (orderId, reason) => post('/orders/cancel', { orderId, reason }),
  /** groups：[{ fields: [{ label, value }] }]；fromStock = true 时从卡密库存发 */
  deliver: (orderId, payload) => post('/orders/deliver', { orderId, ...payload }),
  refund: (orderId, reason) => post('/orders/refund', { orderId, reason }),
  review: (orderId, approve, reason) => post('/orders/review', { orderId, approve, reason }),
  remark: (orderId, remark) => post('/orders/remark', { orderId, remark }),
}

export const familiesApi = {
  list: ({ keyword, page, size }) => get('/families', { keyword, page, size }),
}

export const usersApi = {
  overview: () => get('/users/overview'),
  /** { keyword, vip, active, status, joinedFrom, joinedTo, orderBy, order, page, size } */
  list: (q) => get('/users/list', q),
  detail: (id) => get('/users/detail', { id }),
  perks: (id) => get('/users/perks', { id }),
  savePerks: ({ id, birthday, familyIds }) => post('/users/perks', { id, birthday, familyIds }),
  export: (q) => get('/users/export', q),
  setStatus: (id, status) => post('/users/status', { id, status }),
  remark: (id, remark) => post('/users/remark', { id, remark }),
}

export const settingsApi = {
  get: () => get('/settings'),
  save: (patch) => post('/settings', patch),
  /** 假数据模式：恢复全部初始演示数据 */
  reset: () => post('/dev/reset'),
}
