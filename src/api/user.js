import { get, post } from './request'

export const getProfile = (opts) => get('/user/profile', undefined, opts)
export const getVipFamily = (opts) => get('/user/vip-family', undefined, opts)
export const confirmVipFamily = (boosterIds) => post('/user/vip-family', { boosterIds })

/** 修改个人信息：上传时 avatar 为压缩后的 data URL，返回值为头像地址。 */
export const updateProfile = (patch) => post('/user/profile', patch)

/** 开发辅助：恢复全部初始演示数据（商城和后台一起） */
export const resetMockData = () => post('/dev/reset')
