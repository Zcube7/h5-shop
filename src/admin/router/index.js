import { createRouter, createWebHashHistory } from 'vue-router'
import { reloadOnStaleChunk } from '@/utils/staleChunk'
import { REAL_BACKEND } from '@/config'
import { canVisit, homeOf } from '../roles'
import { useAuthStore } from '../stores/auth'

// meta.menu = 左侧菜单里高亮哪一项（也决定哪些角色能进，见 roles.js）
const routes = [
  { path: '/login', name: 'login', component: () => import('../views/Login.vue'), meta: { title: '登录', public: true } },
  ...(REAL_BACKEND ? [{ path: '/password', name: 'password', component: () => import('../views/Password.vue'), meta: { title: '修改密码' } }] : []),
  {
    path: '/',
    // 布局也按需加载：api/request.js 要引用路由（401 跳登录），静态引用布局会形成循环依赖，热更新时报错
    component: () => import('../layout/AdminLayout.vue'),
    redirect: () => homeOf(useAuthStore().role),
    children: [
      { path: 'dashboard', name: 'dashboard', component: () => import('../views/Dashboard.vue'), meta: { title: '概览', menu: '/dashboard', desc: '今天的经营数据和待办事项' } },
      { path: 'work', name: 'work', component: () => import('../views/work/CsBoard.vue'), meta: { title: '派单台', menu: '/work', desc: '派单、开放报名、开始服务和审核报单' } },
      { path: 'b/work', name: 'booster-work', component: () => import('../views/work/BoosterWork.vue'), meta: { title: '我的接单', menu: '/b/work' } },
      { path: 'b/hall/:orderId?', name: 'booster-hall', component: () => import('../views/work/GrabHall.vue'), meta: { title: '抢单大厅', menu: '/b/hall' } },
      { path: 'assisted', name: 'assisted', component: () => import('../views/orders/AssistedOrder.vue'), meta: { title: '代客下单', menu: '/assisted', desc: '顾客在 KOOK 上找客服时，替顾客录单，提交后进入派单台' } },
      { path: 'orders', name: 'orders', component: () => import('../views/orders/OrderList.vue'), meta: { title: '订单', menu: '/orders', desc: '按状态查找和处理全部订单' } },
      { path: 'withdrawals', name: 'withdrawals', component: () => import('../views/staff/Withdrawals.vue'), meta: { title: '提现结算', menu: '/withdrawals', desc: '审核完成自动进余额，线下打款后在此确认或登记核销' } },
      { path: 'staff', name: 'staff', component: () => import('../views/staff/StaffList.vue'), meta: { title: REAL_BACKEND ? '员工与打手' : '打手管理', menu: '/staff', desc: '员工账号、打手资料和接单状态' } },
      { path: 'families', name: 'families', component: () => import('../views/users/FamilyList.vue'), meta: { title: 'VIP 小家庭', menu: '/families' } },
      { path: 'goods', name: 'goods', component: () => import('../views/goods/GoodsList.vue'), meta: { title: '商品', menu: '/goods' } },
      { path: 'goods/new', name: 'goods-new', component: () => import('../views/goods/GoodsEdit.vue'), meta: { title: '新增商品', menu: '/goods' } },
      { path: 'goods/:id/edit', name: 'goods-edit', component: () => import('../views/goods/GoodsEdit.vue'), meta: { title: '编辑商品', menu: '/goods' } },
      ...(!REAL_BACKEND ? [{ path: 'goods/:id/cards', name: 'goods-cards', component: () => import('../views/goods/GoodsCards.vue'), meta: { title: '卡密库存', menu: '/goods', adminOnly: true } }] : []),
      { path: 'users', name: 'users', component: () => import('../views/users/UserList.vue'), meta: { title: '顾客管理', menu: '/users', desc: '统一查看顾客档案、订单、会员等级和 KOOK 身份' } },
      { path: 'customers', name: 'customers', redirect: '/users' },
      ...(REAL_BACKEND ? [
        { path: 'kook', name: 'kook-dashboard', component: () => import('../views/kook/KookDashboard.vue'), meta: { title: 'KOOK 看板', menu: '/kook', desc: 'KOOK 服务器每天的新进、退出、活跃、回流和在线人数' } },
        { path: 'kook-invites', name: 'kook-invites', component: () => import('../views/kook/KookInvites.vue'), meta: { title: '推广渠道', menu: '/kook-invites', desc: '每个推广来源一条专属 KOOK 邀请链接，比较各渠道带来的人进服、留存和消费' } },
        { path: 'kook-members', name: 'kook-members', component: () => import('../views/staff/KookMembers.vue'), meta: { title: 'KOOK 成员', menu: '/kook-members', desc: '读取 KOOK 服务器成员，绑定员工账号、更新 KOOK 顾客名册' } },
        { path: 'kook-bot', name: 'kook-bot', component: () => import('../views/kook/KookBot.vue'), meta: { title: 'KOOK 机器人', menu: '/kook-bot', desc: '派单通知频道、频道人员管理和新人欢迎私信' } },
      ] : []),
      { path: 'categories', name: 'categories', component: () => import('../views/Categories.vue'), meta: { title: '分类', menu: '/categories' } },
      { path: 'banners', name: 'banners', component: () => import('../views/Banners.vue'), meta: { title: 'Banner', menu: '/banners' } },
      ...(REAL_BACKEND ? [{ path: 'audit', name: 'audit', component: () => import('../views/Audit.vue'), meta: { title: '登录与操作日志', menu: '/audit', adminOnly: true } }] : []),
      { path: 'settings', name: 'settings', component: () => import('../views/Settings.vue'), meta: { title: '店铺设置', menu: '/settings' } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/' },
]

const router = createRouter({
  history: createWebHashHistory(),
  routes,
  scrollBehavior: () => ({ top: 0 }),
})

// 没登录只能看登录页；进了没权限的页面回到这个角色的首页。令牌过期由接口返回 401 时再跳（见 api/request.js）
router.beforeEach((to) => {
  const auth = useAuthStore()
  if (!to.meta.public && !auth.loggedIn) return { name: 'login', query: to.fullPath !== '/' ? { redirect: to.fullPath } : {} }
  if (auth.mustChangePassword && to.name !== 'password') {
    const redirect = to.name === 'login' ? to.query.redirect : to.fullPath
    return { name: 'password', query: { redirect }, replace: true }
  }
  // 从播报进入时，不能用当前客服或管理员身份代替打手报名。
  if (to.name === 'booster-hall' && auth.role !== 'booster') return { name: 'login', query: { redirect: to.fullPath } }
  if (to.name === 'login' && auth.loggedIn) {
    if (auth.role !== 'booster' && typeof to.query.redirect === 'string' && /^\/b\/hall(?:[/?]|$)/.test(to.query.redirect)) return true
    return { path: homeOf(auth.role) }
  }
  if (to.meta.adminOnly && auth.role !== 'admin') return { path: homeOf(auth.role) }
  if (to.meta.menu && !canVisit(to.meta.menu, auth.role)) return { path: homeOf(auth.role) }
  return true
})

router.afterEach((to) => {
  document.title = to.meta.title ? `${to.meta.title} - 管理后台` : '管理后台'
})

reloadOnStaleChunk(router)

export default router
