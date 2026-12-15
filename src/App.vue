<script setup>
import { onUnmounted, watch, watchEffect } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import RefundReasonSheet from '@/components/RefundReasonSheet.vue'
import { useShopStore } from '@/stores/shop'
import { useUserStore } from '@/stores/user'
import { REAL_BACKEND } from '@/config'
import { loginFor, requiresBuyer } from '@/router/buyer'

const route = useRoute()
const router = useRouter()
const user = useUserStore()
const shop = useShopStore()
shop.fetch()

if (REAL_BACKEND) {
  // Cookie 在同源标签页之间共享，只发送「重新检查」信号，不广播用户资料。
  const channel = typeof BroadcastChannel === 'function' ? new BroadcastChannel('h5shop-buyer') : null
  function syncSession() {
    if (!document.hidden) user.checkSession().catch(() => {})
  }
  function expire() {
    if (user.account && route.name === 'GoodsDetail') {
      const query = { ...route.query, book: '1' }
      router.replace(loginFor(router.resolve({ path: route.path, query }).fullPath))
    }
    user.setAccount(null)
  }
  watch(() => user.account?.id, (id, previous) => {
    channel?.postMessage('refresh')
    if (previous && requiresBuyer(route)) router.replace(id ? '/mine' : loginFor(route.fullPath))
  })
  channel?.addEventListener('message', syncSession)
  document.addEventListener('visibilitychange', syncSession)
  window.addEventListener('buyer-session-expired', expire)
  onUnmounted(() => {
    channel?.close()
    document.removeEventListener('visibilitychange', syncSession)
    window.removeEventListener('buyer-session-expired', expire)
  })
}

// 页面标题：「当前页 - 店名」，店名在后台「设置」里改
watchEffect(() => {
  const name = shop.info.shopName
  document.title = route.meta.title ? `${route.meta.title} - ${name}` : name
})

// 推荐、专区、选人保留筛选与滚动位置。
// 「我的」和订单页不缓存，每次进来都拿最新数据。
const CACHED = ['Home', 'Category', 'BoosterList']
</script>

<template>
  <div class="app-shell">
    <router-view v-slot="{ Component, route: r }">
      <component v-if="r.name === 'BuyerLogin'" :is="Component" />
      <keep-alive v-else :key="user.revision" :include="CACHED">
        <component :is="Component" :key="r.meta.tabbar ? r.name : r.path" />
      </keep-alive>
    </router-view>

    <van-tabbar v-if="route.meta.tabbar" route fixed safe-area-inset-bottom active-color="#f44159" inactive-color="#3a404a">
      <van-tabbar-item to="/home" icon="home-o">推荐</van-tabbar-item>
      <van-tabbar-item to="/category">
        <template #icon>
          <svg width="1em" height="1em" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" aria-hidden="true">
            <path d="M6 5.5h12c2.2 0 3 2.2 3.4 4.4l1 7c.4 2.8-2 3.5-3.5 2L15.6 16H8.4l-3.3 2.9c-1.5 1.5-3.9.8-3.5-2l1-7C3 7.7 3.8 5.5 6 5.5Z" />
            <path d="M7.5 8.5v4m-2-2h4m6 .8h.15M18 9.4h.15" />
          </svg>
        </template>
        专区
      </van-tabbar-item>
      <van-tabbar-item to="/boosters" :icon="route.name === 'BoosterList' ? 'friends' : 'friends-o'">选人</van-tabbar-item>
      <van-tabbar-item to="/mine" icon="user-o">我的</van-tabbar-item>
    </van-tabbar>

    <RefundReasonSheet />
  </div>
</template>
