import { defineStore } from 'pinia'

// 登录令牌存在 localStorage（和商城数据的 h5shop: 前缀分开，重置演示数据时它会因为服务端会话被清而失效）
const KEY = 'h5shop-admin-token'

function readToken() {
  try {
    return localStorage.getItem(KEY) || ''
  } catch {
    return ''
  }
}

export const useAuthStore = defineStore('auth', {
  state: () => ({ token: readToken(), name: '' }),
  actions: {
    set({ token, name }) {
      this.token = token
      this.name = name || ''
      try {
        localStorage.setItem(KEY, token)
      } catch {
        /* 隐私模式下存不了就只在内存里 */
      }
    },
    clear() {
      this.token = ''
      this.name = ''
      try {
        localStorage.removeItem(KEY)
      } catch {
        /* 同上 */
      }
    },
  },
})
