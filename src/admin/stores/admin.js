import { defineStore } from 'pinia'
import { REAL_BACKEND } from '@/config'
import { authApi, ordersApi, settingsApi, withdrawalsApi } from '../api'
import { useAuthStore } from './auth'

// 后台全局状态：店名（顶栏）、待办数（菜单红点）、订单 / 用户抽屉、数据版本号
export const useAdminStore = defineStore('admin', {
  state: () => ({
    shopName: '',
    lowStock: 5, // 库存告急阈值（设置里改）
    todo: { dispatching: 0, awaitingStart: 0, confirming: 0, delivering: 0, refunding: 0 },
    pendingWithdrawals: 0,
    // 抽屉挂在布局里只放一份，任何页面都能打开；两个可以叠着开（用户详情里点订单）
    orderId: '',
    userId: '',
    // 抽屉里改了订单 / 用户后加一，列表页据此刷新
    version: 0,
  }),
  getters: {
    canReviewReports: () => useAuthStore().role === 'admin',
    // 所有人都能跟进报单进度，只有管理员的待办计入报单审核。
    workCount() {
      return this.todo.dispatching + this.todo.awaitingStart + (this.canReviewReports ? this.todo.confirming : 0)
    },
    ordersCount: (s) => (REAL_BACKEND ? 0 : s.todo.delivering) + s.todo.refunding,
    withdrawalsCount: (s) => s.pendingWithdrawals,
  },
  actions: {
    async refreshShop() {
      const me = await authApi.me().catch(() => null)
      if (!me) return
      this.shopName = me.shopName
      useAuthStore().name = me.name
      if (!REAL_BACKEND && me.role === 'admin') {
        const s = await settingsApi.get().catch(() => null)
        if (s) this.lowStock = s.lowStock
      }
    },
    async refreshTodo() {
      if (useAuthStore().role === 'booster') return // 打手看不到全店订单
      const [c, w] = await Promise.all([
        ordersApi.counts().catch(() => null),
        withdrawalsApi.pendingCount().catch(() => null),
      ])
      if (c) this.todo = { dispatching: c.dispatching, awaitingStart: c.awaitingStart ?? 0, confirming: c.confirming, delivering: c.delivering, refunding: c.refunding }
      if (w) this.pendingWithdrawals = w.pending ?? 0
    },
    openOrder(id) {
      this.orderId = id
    },
    /** 从订单详情点买家：先关掉订单抽屉，露出用户抽屉（用户抽屉里再点订单，订单抽屉会叠在上面） */
    openUser(id) {
      this.orderId = ''
      this.userId = id
    },
    /** 改了数据：刷新待办数，通知列表页 */
    changed() {
      this.version += 1
      this.refreshTodo()
    },
  },
})
