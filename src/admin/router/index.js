import { createRouter, createWebHashHistory } from 'vue-router'
import { useAuthStore } from '../stores/auth'

// meta.menu = 左侧菜单里高亮哪一项
const routes = [
  { path: '/login', name: 'login', component: () => import('../views/Login.vue'), meta: { title: '登录', public: true } },
  {
    path: '/',
    // 布局也按需加载：api/request.js 要引用路由（401 跳登录），静态引用布局会形成循环依赖，热更新时报错
    component: () => import('../layout/AdminLayout.vue'),
    redirect: '/dashboard',
    children: [
      { path: 'dashboard', name: 'dashboard', component: () => import('../views/Dashboard.vue'), meta: { title: '概览', menu: '/dashboard' } },
      { path: 'goods', name: 'goods', component: () => import('../views/goods/GoodsList.vue'), meta: { title: '商品', menu: '/goods' } },
      { path: 'goods/new', name: 'goods-new', component: () => import('../views/goods/GoodsEdit.vue'), meta: { title: '新增商品', menu: '/goods' } },
      { path: 'goods/:id/edit', name: 'goods-edit', component: () => import('../views/goods/GoodsEdit.vue'), meta: { title: '编辑商品', menu: '/goods' } },
      { path: 'goods/:id/cards', name: 'goods-cards', component: () => import('../views/goods/GoodsCards.vue'), meta: { title: '卡密库存', menu: '/goods' } },
      { path: 'orders', name: 'orders', component: () => import('../views/orders/OrderList.vue'), meta: { title: '订单', menu: '/orders' } },
      { path: 'users', name: 'users', component: () => import('../views/users/UserList.vue'), meta: { title: '用户', menu: '/users' } },
      { path: 'categories', name: 'categories', component: () => import('../views/Categories.vue'), meta: { title: '分类', menu: '/categories' } },
      { path: 'banners', name: 'banners', component: () => import('../views/Banners.vue'), meta: { title: 'Banner', menu: '/banners' } },
      { path: 'settings', name: 'settings', component: () => import('../views/Settings.vue'), meta: { title: '店铺设置', menu: '/settings' } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/dashboard' },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

// 没登录只能看登录页；令牌过期由接口返回 401 时再跳（见 api/request.js）
router.beforeEach((to) => {
  const auth = useAuthStore()
  if (!to.meta.public && !auth.token) return { name: 'login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : {} }
  if (to.name === 'login' && auth.token) return { path: '/dashboard' }
  return true
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} - 管理后台` : '管理后台'
})

export default router
