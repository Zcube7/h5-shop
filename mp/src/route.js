// 两种身份各自的首页。
export const HOME = { staff: '/pkg-booster/work/work', buyer: '/pkg-buyer/orders/orders' }

// 按这个微信当前的身份决定进哪个页面。没有可去的页面时返回 false，由启动页显示说明。
// 同时绑了打手和顾客的，先进打手工作台，两边的「我的」里可以互相切换。
export function enter(state) {
  let url = ''
  if (state.staff) url = state.staff.mustChangePassword ? '/pages/bind/bind?step=password' : HOME.staff
  else if (state.buyer) url = HOME.buyer
  else if (state.open.buyer || state.open.booster) url = '/pages/bind/bind'
  if (url) uni.reLaunch({ url })
  return !!url
}

export const SIGNED_OUT = 'mp-signed-out'

/**
 * 接口说「没登录」或「没权限」：绑定被解除、账号停用或调岗、要先改密码、小程序被关闭。
 * 回启动页重新判断该去哪，返回 true 表示已经处理。
 */
export function lost(error) {
  if (error?.code !== 401 && error?.code !== 403) return false
  uni.reLaunch({ url: '/pages/launch/launch' })
  return true
}
