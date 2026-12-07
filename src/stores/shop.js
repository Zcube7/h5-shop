import { defineStore } from 'pinia'
import { getShopInfo } from '@/api/shop'
import { SHOP_NAME } from '@/config'

// 店铺信息：店名（页面标题、首页）、客服联系方式、首页公告、退款规则
export const useShopStore = defineStore('shop', {
  state: () => ({
    info: { shopName: SHOP_NAME, contact: '', notice: '', refundEnabled: true, refundDays: 7 },
    loaded: false,
  }),
  actions: {
    /** 拿不到就沿用默认值，不影响逛店 */
    async fetch() {
      try {
        this.info = await getShopInfo()
        this.loaded = true
      } catch {
        /* 静默 */
      }
      return this.info
    },
  },
})
