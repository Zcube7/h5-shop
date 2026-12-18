// 解除绑定、退出登录：两端的「我的」页都用。
import { api } from './api/index.js'
import { SIGNED_OUT } from './route.js'
import { confirm, toast } from './utils/ui.js'

const launch = () => uni.reLaunch({ url: '/pages/launch/launch' })

async function unbind(realm, content) {
  if (!(await confirm({ title: '解除绑定', content, confirmText: '解除' }))) return
  try {
    await api.unbind(realm)
    launch()
  } catch (error) {
    toast(error)
  }
}

export const unbindStaff = () => unbind('staff', '解除后这个微信不能再进入打手工作台，需要重新用账号密码登录。')
export const unbindBuyer = () => unbind('buyer', '解除后这个微信不能再查看订单和会员等级。重新绑定要向客服再要一个开通码。')

export async function signOut() {
  await api.logout()
  uni.setStorageSync(SIGNED_OUT, '1')
  launch()
}
