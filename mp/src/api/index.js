import { API_BASE } from '../config.js'
import { session } from '../store/session.js'
import { createClient } from './core.js'

let TOKEN_KEY = 'mp-token'
// #ifdef H5
let previewCode = 'h5-preview'
// 浏览器预览里没有微信。在地址上加 ?wx=名字 就换成另一个「微信」，各自记自己的登录状态；
// customer 是预览后端（scripts/preview-api.mjs）里已经绑定好的顾客，其他名字都是还没绑定的新微信。
const wx = new URLSearchParams(location.search).get('wx') || ''
if (/^[a-z0-9]{1,16}$/.test(wx)) {
  TOKEN_KEY += '-' + wx
  previewCode += '-' + wx
}
// #endif

export const api = createClient({
  base: API_BASE,
  request: (options) => new Promise((resolve, reject) => {
    uni.request({ ...options, timeout: 15000, success: resolve, fail: reject })
  }),
  getCode: () => new Promise((resolve, reject) => {
    // #ifndef H5
    uni.login({ provider: 'weixin', success: (result) => resolve(result.code), fail: reject })
    // #endif
    // #ifdef H5
    // 浏览器里没有微信登录。预览时发一个固定的登录码：真实的微信接口不认它，只有预览后端（scripts/preview-api.mjs）才认。
    resolve(previewCode)
    // #endif
  }),
  storage: {
    get: () => uni.getStorageSync(TOKEN_KEY),
    set: (token) => (token ? uni.setStorageSync(TOKEN_KEY, token) : uni.removeStorageSync(TOKEN_KEY)),
  },
  onState: (state) => session.apply(state),
})

// 打手端接口，路径和网页后台的打手工作台相同。改订单的操作都带上页面看到的版本号，
// 订单在别处变过时后端会拒绝（409），页面提示后刷新。
const act = (path, order, extra, options) => api.post(path, { orderId: order.id, version: order.version, ...extra }, options)
const other = (path, boosterId, extra) => api.post('/admin/booster/partner/' + path, { boosterId, ...extra })

export const booster = {
  me: () => api.get('/admin/me'),
  workbench: () => api.get('/admin/booster/workbench'),
  setShift: (shift) => api.post('/admin/me/status', { shift }),
  changePassword: (oldPassword, newPassword) => api.post('/admin/me/password', { oldPassword, newPassword }),
  games: () => api.get('/admin/games'),
  saveProfile: (profile) => api.post('/admin/me/profile', profile),

  order: (id) => api.get('/admin/booster/order', { id }),
  accept: (order) => act('/admin/booster/accept', order),
  decline: (order, reason) => act('/admin/booster/decline', order, { reason }),
  giveUp: (order, reason) => act('/admin/booster/give-up', order, { reason }),
  /** key：这次报单的请求编号，重试时带同一个。 */
  report: (order, text, images, key) => act('/admin/booster/report', order, { text, images }, { key }),
  /** month 形如 '2026-12'，不传是本月。 */
  orders: (month) => api.get('/admin/booster/orders', month ? { month } : undefined),

  hall: () => api.get('/admin/booster/hall'),
  apply: (order, mode, partnerId) => act('/admin/booster/hall/apply', order, { mode, ...(partnerId && { partnerId }) }),
  withdraw: (order) => act('/admin/booster/hall/withdraw', order),

  partner: () => api.get('/admin/booster/partner'),
  invite: (id) => other('invite', id),
  respond: (id, accept) => other('respond', id, { accept }),
  cancelInvite: (id) => other('cancel', id),
  unbindPartner: (id) => other('unbind', id),
}


// 顾客端接口，路径和 H5 商城相同。小程序里只开放订单、售后和会员这一部分，不能浏览商品和下单。
export const buyer = {
  shop: () => api.get('/shop/info'),
  counts: () => api.get('/orders/counts'),
  /** status：all、ongoing（进行中）、completed、aftersale（售后） */
  orders: (status, page, size) => api.get('/orders/list', { status, page, size }),
  order: (id) => api.get('/orders/detail', { id }),
  setTeamCode: (order, teamCode) => api.post('/orders/team-code', { orderId: order.id, teamCode, version: order.version }),
  cancel: (order) => api.post('/orders/cancel', { orderId: order.id }),
  refund: (order, reason) => api.post('/orders/refund', { orderId: order.id, reason }),
  cancelRefund: (order) => api.post('/orders/refund-cancel', { orderId: order.id }),

  profile: () => api.get('/user/profile'),
  saveProfile: (patch) => api.post('/user/profile', patch),
  family: () => api.get('/user/vip-family'),
  lockFamily: (boosterIds) => api.post('/user/vip-family', { boosterIds }),
}
