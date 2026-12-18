import { get, post } from './request'

// 会话由同源 Cookie 管理。恢复码只在生成它的页面临时显示。
export const getSession = () => get('/auth/me', undefined, { silent: true })
export const login = (username, password) => post('/auth/login', { username, password })
export const register = (username, password, confirmPassword, activationCode) =>
  post('/auth/register', { username, password, confirmPassword, returning: !!activationCode, activationCode })
export const changePassword = (oldPassword, newPassword, confirmPassword) =>
  post('/auth/password', { oldPassword, newPassword, confirmPassword })
export const replaceRecoveryCode = (password) => post('/auth/recovery-code', { password })
export const recover = (username, recoveryCode, newPassword, confirmPassword) =>
  post('/auth/recover', { username, recoveryCode, newPassword, confirmPassword })
export const logout = () => post('/auth/logout')
