import { defineStore } from 'pinia'
import { getProfile, updateProfile } from '@/api/user'
import { getSession, logout } from '@/api/auth'
import { REAL_BACKEND } from '@/config'

// 个人信息：「我的」页和编辑页共用
export const useUserStore = defineStore('user', {
  state: () => ({ profile: null, account: null, checked: false, revision: 0 }),
  getters: {
    guest: (state) => REAL_BACKEND && !state.account,
  },
  actions: {
    setAccount(session) {
      this.checked = true
      if (this.account?.id !== session?.id) {
        this.profile = null
        this.revision++
      }
      // 注册接口还会返回恢复码，不能把它带入全局状态。
      this.account = session ? { id: session.id, username: session.username, nickname: session.nickname } : null
    },
    async checkSession() {
      if (!REAL_BACKEND) return
      const revision = this.revision
      const session = await getSession()
      if (revision === this.revision) this.setAccount(session)
    },
    async signOut() {
      await logout()
      this.setAccount(null)
    },
    async fetch(opts) {
      if (this.guest) return null
      const revision = this.revision
      const profile = await getProfile(opts)
      if (revision === this.revision) this.profile = profile
      return this.profile
    },
    async update(patch) {
      const revision = this.revision
      const profile = await updateProfile(patch)
      if (revision === this.revision) this.profile = profile
      return this.profile
    },
  },
})
