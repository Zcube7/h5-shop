import { defineStore } from 'pinia'
import { ordersApi, settingsApi } from '../api'

// 后台全局状态：店名（顶栏）、订单待办数（菜单红点）、订单 / 用户抽屉、数据版本号
export const useAdminStore = defineStore('admin', {
  state: () => ({
    shopName: '',
    lowStock: 5, // 库存告急阈值（设置里改）
    todo: { delivering: 0, refunding: 0 },
    // 抽屉挂在布局里只放一份，任何页面都能打开；两个可以叠着开（用户详情里点订单）
    orderId: '',
    userId: '',
    // 抽屉里改了订单 / 用户后加一，列表页据此刷新
    version: 0,
  }),
  getters: {
    todoCount: (s) => s.todo.delivering + s.todo.refunding,
  },
  actions: {
    async refreshShop() {
      const s = await settingsApi.get().catch(() => null)
      if (s) {
        this.shopName = s.shopName
        this.lowStock = s.lowStock
      }
    },
    async refreshTodo() {
      const c = await ordersApi.counts().catch(() => null)
      if (c) this.todo = { delivering: c.delivering, refunding: c.refunding }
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
