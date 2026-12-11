import { defineStore } from 'pinia'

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

const saved = read()

export const useAuthStore = defineStore('auth', {
  state: () => ({
    token: saved?.token || '',
    role: saved?.role || '', // admin | cs | booster
    name: saved?.name || '',
    username: saved?.username || '',
  }),
  actions: {
    set({ token, role, name, username }) {
      Object.assign(this, { token, role, name: name || '', username: username || '' })
      try {
        localStorage.setItem(KEY, JSON.stringify({ token, role, name, username }))
      } catch {
        /* 隐私模式下存不了就只在内存里 */
      }
    },
    clear() {
      Object.assign(this, { token: '', role: '', name: '', username: '' })
      try {
        localStorage.removeItem(KEY)
      } catch {
        /* 同上 */
      }
    },
  },
})
