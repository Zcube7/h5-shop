import { defineStore } from 'pinia'
import { REAL_BACKEND } from '@/config'

// 登录状态存在 localStorage（和商城数据的 h5shop: 前缀分开；重置演示数据时服务端会话被清，它会因 401 失效）
const KEY = 'h5shop-admin-auth'

function read() {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) || 'null')
    return v && v.token && v.role ? v : null
  } catch {
    return null
  }
}

// 真实后台的会话由同源 HttpOnly Cookie 管理。角色、账号和改密状态只保存在内存。
const saved = REAL_BACKEND ? null : read()

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: saved?.token || '',
    id: saved?.id || '',
    mustChangePassword: false,
    role: saved?.role || '', // admin | cs | booster
    name: saved?.name || '',
    avatar: '',
    kookAvatar: '',
    username: saved?.username || '',
  }),
  getters: {
    loggedIn: (s) => REAL_BACKEND ? !!s.id && ['admin', 'cs', 'booster'].includes(s.role) : !!s.token,
  },
  actions: {
    set({ id, token, role, name, username, mustChangePassword, avatar = '', kookAvatar = '' }) {
      Object.assign(this, {
        avatar, kookAvatar,
        id: id || '', token: REAL_BACKEND ? '' : token, role, name: name || '', username: username || '',
        mustChangePassword: REAL_BACKEND && !!mustChangePassword,
      })
      if (REAL_BACKEND) return
      try {
        localStorage.setItem(KEY, JSON.stringify({ id, token, role, name, username }))
      } catch {
        /* 隐私模式下存不了就只在内存里 */
      }
    },
    clear() {
      Object.assign(this, { id: '', token: '', role: '', name: '', username: '', mustChangePassword: false, avatar: '', kookAvatar: '' })
      if (REAL_BACKEND) return
      try {
        localStorage.removeItem(KEY)
      } catch {
        /* 同上 */
      }
    },
  },
})
