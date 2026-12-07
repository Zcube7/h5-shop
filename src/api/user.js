import { get, post } from './request'

export const getProfile = () => get('/user/profile')

/** 修改个人信息：{ nickname?, avatarColor?, phone?, email?, bio? } */
export const updateProfile = (patch) => post('/user/profile', patch)

/** 开发辅助：恢复全部初始演示数据（商城和后台一起） */
export const resetMockData = () => post('/dev/reset')
