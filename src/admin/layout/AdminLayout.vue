<script setup>
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowDown, Switch } from '@element-plus/icons-vue'
import { BRAND, REAL_BACKEND, SHOP_NAME, USE_MOCK } from '@/config'
import { ROLE_TEXT, SWITCH_ACCOUNTS } from '@/constants/staff'
import ProfileAvatar from '@/components/ProfileAvatar.vue'
import OrderDrawer from '../views/orders/OrderDrawer.vue'
import UserDrawer from '../views/users/UserDrawer.vue'
import { authApi } from '../api'
import { menuGroupsOf } from '../roles'
import { useAdminStore } from '../stores/admin'
import { useAuthStore } from '../stores/auth'
import { switchTo } from '../utils/demo'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const admin = useAdminStore()

const groups = computed(() => menuGroupsOf(auth.role))
const initial = computed(() => Array.from(auth.name || '?')[0])
const badge = (m) => (m.todo === 'work' ? admin.workCount : m.todo === 'orders' ? admin.ordersCount : m.todo === 'withdrawals' ? admin.withdrawalsCount : 0)
function badgeTitle(m) {
  if (m.todo === 'withdrawals') return `待打款提现 ${admin.withdrawalsCount}`
  const { dispatching, awaitingStart, confirming, delivering, refunding } = admin.todo
  if (m.todo !== 'work') return REAL_BACKEND ? `售后申请 ${refunding}` : `待发货 ${delivering}，售后申请 ${refunding}`
  const work = `待派单 ${dispatching}，待开始 ${awaitingStart}`
  return admin.canReviewReports ? `${work}，待审核报单 ${confirming}` : work
}

// 待办数：切回这个标签页时、以及每 15 秒刷新一次（别的标签页可能刚派了单、报了单）
async function onFocus() {
  if (REAL_BACKEND) {
    const me = await authApi.me({ silent: true }).catch(() => null)
    if (!me || !auth.loggedIn) return
    // 同源 Cookie 可能已在另一个标签页切换账号。重新进入路由守卫，清除旧角色的数据。
    if (me.id !== auth.id || me.role !== auth.role || me.mustChangePassword) return window.location.reload()
    auth.set(me)
    admin.shopName = me.shopName
  }
  admin.refreshTodo()
}
let timer = 0

onMounted(() => {
  admin.refreshShop()
  admin.refreshTodo()
  window.addEventListener('focus', onFocus)
  timer = window.setInterval(() => {
    if (!document.hidden) onFocus()
  }, 15_000)
})
onBeforeUnmount(() => {
  window.removeEventListener('focus', onFocus)
  window.clearInterval(timer)
})

// 换页面时关掉订单 / 用户抽屉（抽屉挂在布局上，不随页面卸载）
watch(
  () => route.path,
  () => {
    admin.orderId = ''
    admin.userId = ''
  },
)

const openShop = () => window.open('./index.html', '_blank')

async function onCommand(cmd) {
  if (cmd === 'password' && REAL_BACKEND) return router.push({ name: 'password', query: { redirect: route.fullPath } })
  if (cmd === 'logout') {
    try {
      await authApi.logout()
    } catch {
      if (REAL_BACKEND) {
        if (auth.loggedIn) ElMessage.error('退出失败，请重试')
        return
      }
    }
    admin.$reset()
    auth.clear()
    router.replace({ name: 'login' })
  } else if (cmd.startsWith('as:')) {
    switchTo(cmd.slice(3)).catch(() => {})
  }
}
</script>

<template>
  <el-container class="layout" :class="{ 'dispatch-layout': REAL_BACKEND || route.path === '/work' || auth.role === 'booster' }">
    <el-aside class="aside">
      <div class="brand">
        <img class="logo" :src="BRAND.avatar" alt="" />
        <span class="ellipsis">{{ admin.shopName || SHOP_NAME }}</span>
        <small>后台</small>
      </div>
      <el-menu :default-active="route.meta.menu" router class="menu">
        <el-menu-item-group v-for="g in groups" :key="g.key" :title="g.title">
          <el-menu-item v-for="m in g.items" :key="m.path" :index="m.path">
            <el-icon><component :is="m.icon" /></el-icon>
            <span>{{ m.title }}</span>
            <el-badge v-if="m.todo && badge(m)" :value="badge(m)" :max="99" class="menu-badge" :title="badgeTitle(m)" />
          </el-menu-item>
        </el-menu-item-group>
      </el-menu>
    </el-aside>

    <el-container class="right">
      <el-header class="header">
        <div class="heading">
          <span class="page-title">{{ route.meta.title }}</span>
          <span v-if="route.meta.desc" class="page-desc">{{ route.meta.desc }}</span>
        </div>
        <div class="header-right">
          <el-button v-if="auth.role === 'admin'" link type="primary" @click="openShop">打开商城</el-button>
          <el-dropdown v-if="USE_MOCK && !REAL_BACKEND" trigger="click" @command="onCommand">
            <span class="switch-btn"><el-icon><Switch /></el-icon>切换角色</span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-for="a in SWITCH_ACCOUNTS" :key="a.username" :command="`as:${a.username}`" :disabled="a.username === auth.username">
                  <span class="sw-role">{{ ROLE_TEXT[a.role] }}</span>{{ a.name }}
                  <span class="sw-user">{{ a.username }}</span>
                </el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
          <el-dropdown trigger="click" @command="onCommand">
            <span class="who">
              <ProfileAvatar v-if="auth.avatar || auth.kookAvatar" :name="auth.name" :avatar="auth.avatar"
                :kook-avatar="auth.kookAvatar" :size="32" color="#64748b" />
              <span v-else class="me-avatar" :class="'role-' + auth.role" aria-hidden="true">{{ initial }}</span>
              <span class="me-text">
                <span class="name ellipsis" :title="auth.name">{{ auth.name }}</span>
                <span class="role">{{ ROLE_TEXT[auth.role] }}</span>
              </span>
              <el-icon class="caret"><ArrowDown /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item v-if="REAL_BACKEND" command="password">修改密码</el-dropdown-item>
                <el-dropdown-item command="logout">退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </el-header>
      <el-main class="main">
        <!-- 新建和编辑共用一个页面，切换商品时不能沿用上一件的价格与图片。 -->
        <router-view :key="route.meta.menu === '/goods' ? route.path : undefined" />
      </el-main>
    </el-container>

    <OrderDrawer />
    <UserDrawer />
  </el-container>
</template>

<style scoped>
.layout {
  min-height: 100vh;
}
.aside {
  position: sticky;
  top: 0;
  width: var(--admin-aside-w);
  height: 100vh;
  overflow-y: auto;
  background: #fff;
  border-right: 1px solid var(--line);
  scrollbar-width: thin;
}
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  height: var(--admin-header-h);
  padding: 0 18px;
  font-size: 16px;
  font-weight: 650;
  color: var(--text-1);
}
.logo {
  flex: none;
  width: 32px;
  height: 32px;
  object-fit: cover;
  border-radius: 9px;
  box-shadow: 0 0 0 1px rgba(238, 65, 128, 0.25);
}
.brand small {
  flex: none;
  padding: 1px 6px;
  font-size: 11px;
  font-weight: 600;
  color: var(--brand-ink);
  background: var(--brand-tint);
  border-radius: 4px;
}
.menu {
  --el-menu-item-height: 40px;
  --el-menu-hover-bg-color: var(--fill);
  --el-menu-text-color: var(--text-2);
  --el-menu-active-color: var(--text-1);
  padding: 4px 10px 16px;
  border-right: none;
}
.menu :deep(.el-menu-item-group__title) {
  padding: 16px 10px 6px !important;
  font-size: 12px;
  font-weight: 600;
  color: #94a3b8;
  letter-spacing: 0.04em;
}
.menu :deep(.el-menu-item) {
  position: relative;
  margin: 2px 0;
  padding: 0 12px !important;
  font-size: 14px;
  border-radius: 8px;
}
.menu :deep(.el-menu-item .el-icon) {
  color: #94a3b8;
}
.menu :deep(.el-menu-item.is-active) {
  font-weight: 650;
  background: var(--brand-tint);
}
.menu :deep(.el-menu-item.is-active .el-icon) {
  color: var(--brand);
}
.menu :deep(.el-menu-item.is-active)::before {
  content: '';
  position: absolute;
  top: 10px;
  bottom: 10px;
  left: 0;
  width: 3px;
  background: var(--brand);
  border-radius: 0 3px 3px 0;
}
.menu-badge {
  margin-left: auto;
  line-height: 1;
}
.right {
  min-width: 0;
}
.header {
  position: sticky;
  top: 0;
  z-index: 10;
  display: flex;
  align-items: center;
  height: var(--admin-header-h);
  padding: 0 24px;
  background: rgba(255, 255, 255, 0.92);
  border-bottom: 1px solid var(--line);
  backdrop-filter: saturate(1.4) blur(8px);
}
.heading {
  display: flex;
  align-items: baseline;
  gap: 12px;
  min-width: 0;
}
.page-title {
  flex: none;
  font-size: 17px;
  font-weight: 650;
}
.page-desc {
  overflow: hidden;
  font-size: 13px;
  color: var(--text-3);
  white-space: nowrap;
  text-overflow: ellipsis;
}
.header-right {
  display: flex;
  flex: none;
  gap: 18px;
  align-items: center;
  margin-left: auto;
}
.who {
  display: flex;
  gap: 9px;
  align-items: center;
  padding: 4px 6px 4px 4px;
  cursor: pointer;
  outline: none;
  border-radius: 999px;
  transition: background 0.15s;
}
.who:hover,
.who:focus-visible {
  background: var(--fill);
}
.me-avatar {
  display: inline-flex;
  flex: none;
  align-items: center;
  justify-content: center;
  width: 32px;
  height: 32px;
  font-size: 14px;
  font-weight: 650;
  color: #fff;
  border-radius: 50%;
  background: #64748b;
}
.me-avatar.role-admin { background: linear-gradient(135deg, var(--brand-2), var(--brand)); }
.me-avatar.role-cs { background: linear-gradient(135deg, #5b8def, var(--accent)); }
.me-avatar.role-booster { background: linear-gradient(135deg, #34b38a, #08775d); }
.me-text {
  display: flex;
  flex-direction: column;
  min-width: 0;
  line-height: 1.25;
}
.me-text .role {
  font-size: 12px;
  color: var(--text-3);
}
.caret {
  color: var(--text-3);
}
.main {
  padding: 24px;
}
.name { max-width: min(28vw, 180px); font-weight: 600; font-size: 13px; }
.switch-btn {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 5px 10px;
  font-size: 13px;
  color: var(--text-2);
  cursor: pointer;
  outline: none;
  border: 1px solid var(--line);
  border-radius: 6px;
}
.switch-btn:hover {
  color: var(--brand);
  border-color: #ff9fc0;
}
.sw-role {
  display: inline-block;
  width: 3.6em;
  color: var(--text-3);
}
.sw-user {
  margin-left: 8px;
  font-size: 12px;
  color: var(--text-3);
}
@media (max-width: 1280px) {
  .page-desc { display: none; }
}
@media (max-width: 1180px) {
  .dispatch-layout { --admin-aside-w: 172px; }
  /* 侧栏变窄后去掉「后台」小标，店名完整显示 */
  .dispatch-layout .brand { padding: 0 14px; }
  .dispatch-layout .brand small { display: none; }
  .dispatch-layout .main { padding: 16px; }
  .dispatch-layout .header { padding: 0 16px; }
}
@media (max-width: 900px) {
  .dispatch-layout { flex-direction: column; }
  .dispatch-layout .brand { display: none; }
  .dispatch-layout .aside { position: static; width: 100%; height: auto; border: 0; }
  .dispatch-layout .menu { display: flex; padding: 0 6px; overflow-x: auto; border-bottom: 1px solid var(--line-soft); }
  .dispatch-layout .menu :deep(.el-menu-item-group__title) { display: none; }
  .dispatch-layout .menu :deep(.el-menu-item-group),
  .dispatch-layout .menu :deep(.el-menu-item-group > ul) { display: contents; }
  .dispatch-layout .menu :deep(.el-menu-item) { flex: none; height: 44px; margin: 4px 0; }
  .dispatch-layout .menu :deep(.el-menu-item.is-active)::before { display: none; }
  .dispatch-layout .menu-badge { margin-left: 6px; }
  .dispatch-layout .header { padding: 0 12px; height: auto; min-height: 52px; gap: 6px; flex-wrap: wrap; }
  .dispatch-layout .header-right { gap: 8px; flex-wrap: wrap; }
  .dispatch-layout .me-text .role { display: none; }
  .dispatch-layout .main { padding: 10px; }
}
</style>
