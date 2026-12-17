import { createRouter, createWebHashHistory } from 'vue-router'
import { reloadOnStaleChunk } from '@/utils/staleChunk'
import Home from '@/views/home/Home.vue'
import { REAL_BACKEND } from '@/config'
import { useUserStore } from '@/stores/user'
import { loginFor, requiresBuyer } from './buyer'

// meta.tabbar = 显示底部切换栏的一级页面
const routes = [
  { path: '/', redirect: '/home' },
  { path: '/home', name: 'Home', component: Home, meta: { tabbar: true, title: '推荐' } },
  { path: '/category', name: 'Category', component: () => import('@/views/category/Category.vue'), meta: { tabbar: true, title: '专区' } },
  { path: '/boosters', name: 'BoosterList', component: () => import('@/views/boosters/BoosterList.vue'), meta: { tabbar: true, title: '打手列表' } },
  { path: '/mine', name: 'Mine', component: () => import('@/views/mine/Mine.vue'), meta: { tabbar: true, title: '我的' } },
  { path: '/mine/profile', name: 'ProfileEdit', component: () => import('@/views/mine/ProfileEdit.vue'), meta: { title: '个人信息', buyer: true } },
  ...(REAL_BACKEND ? [
    { path: '/login', name: 'BuyerLogin', component: () => import('@/views/mine/BuyerAccount.vue'), meta: { title: '登录与注册' } },
    { path: '/mine/security', name: 'BuyerSecurity', component: () => import('@/views/mine/BuyerAccount.vue'), meta: { title: '账号安全', buyer: true } },
  ] : []),
  { path: '/mine/vip', name: 'VipBenefits', component: () => import('@/views/mine/VipBenefits.vue'), meta: { title: 'VIP 权益' } },
  { path: '/goods/:id', name: 'GoodsDetail', component: () => import('@/views/goods/GoodsDetail.vue'), meta: { title: '商品详情' } },
  { path: '/order/confirm', name: 'OrderConfirm', component: () => import('@/views/order/OrderConfirm.vue'), meta: { title: '确认订单', buyer: true } },
  { path: '/orders', name: 'OrderList', component: () => import('@/views/order/OrderList.vue'), meta: { title: '我的订单', buyer: true } },
  { path: '/order/:id', name: 'OrderDetail', component: () => import('@/views/order/OrderDetail.vue'), meta: { title: '订单详情', buyer: true } },
  { path: '/:pathMatch(.*)*', redirect: '/home' },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  // 二级页用整页滚动，进来时回到顶部；Tab 页有自己的滚动容器，由 useKeepScroll 负责
  scrollBehavior: () => ({ top: 0 }),
})

if (REAL_BACKEND) {
  router.beforeEach(async (to) => {
    const user = useUserStore()
    if (!user.checked) await user.checkSession().catch(() => {})
    if (user.guest && requiresBuyer(to)) return loginFor(to.fullPath)
    if (user.account && to.name === 'BuyerLogin') return '/mine'
  })
}

reloadOnStaleChunk(router)

export default router
