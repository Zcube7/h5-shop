<script setup>
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ElMessage } from 'element-plus'
import { ArrowDown, Shop, Switch } from '@element-plus/icons-vue'
import { REAL_BACKEND, USE_MOCK } from '@/config'
import { ROLE_TEXT, SWITCH_ACCOUNTS } from '@/constants/staff'
import OrderDrawer from '../views/orders/OrderDrawer.vue'
import UserDrawer from '../views/users/UserDrawer.vue'
import { authApi } from '../api'
import { menuOf } from '../roles'
import { useAdminStore } from '../stores/admin'
import { useAuthStore } from '../stores/auth'
import { switchTo } from '../utils/demo'

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const admin = useAdminStore()

const menu = computed(() => menuOf(auth.role))
const badge = (m) => (m.todo === 'work' ? admin.workCount : m.todo === 'orders' ? admin.ordersCount : 0)
function badgeTitle(m) {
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
        <el-icon :size="20"><Shop /></el-icon>
        <span class="ellipsis">{{ admin.shopName || '小店' }}</span>
        <small>后台</small>
      </div>
      <el-menu :default-active="route.meta.menu" router class="menu">
        <el-menu-item v-for="m in menu" :key="m.path" :index="m.path">
          <el-icon><component :is="m.icon" /></el-icon>
          <span>{{ m.title }}</span>
          <el-badge v-if="m.todo && badge(m)" :value="badge(m)" :max="99" class="menu-badge" :title="badgeTitle(m)" />
        </el-menu-item>
      </el-menu>
    </el-aside>

    <el-container class="right">
      <el-header class="header">
        <span class="page-title">{{ route.meta.title }}</span>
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
              <el-tag size="small" effect="plain" :type="auth.role === 'admin' ? 'danger' : auth.role === 'cs' ? 'primary' : 'success'">{{ ROLE_TEXT[auth.role] }}</el-tag>
              <span class="name ellipsis" :title="auth.name">{{ auth.name }}</span>
              <el-icon><ArrowDown /></el-icon>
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
  border-right: 1px solid #e5e6eb;
}
.brand {
  display: flex;
  align-items: center;
  gap: 8px;
  height: var(--admin-header-h);
  padding: 0 20px;
  font-size: 16px;
  font-weight: 600;
  color: #ff6034;
  border-bottom: 1px solid #f2f3f5;
}
.brand small {
  flex: none;
  font-size: 12px;
  font-weight: normal;
  color: var(--text-3);
}
.menu {
  border-right: none;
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
  background: #fff;
  border-bottom: 1px solid #e5e6eb;
}
.page-title {
  font-size: 16px;
  font-weight: 600;
}
.header-right {
  display: flex;
  gap: 20px;
  align-items: center;
  margin-left: auto;
}
.who {
  display: flex;
  gap: 4px;
  align-items: center;
  cursor: pointer;
  outline: none;
}
.main {
  padding: 20px;
}
.name { max-width: min(28vw, 180px); }
.switch-btn {
  display: flex;
  gap: 4px;
  align-items: center;
  padding: 4px 10px;
  font-size: 13px;
  color: var(--text-2);
  cursor: pointer;
  outline: none;
  border: 1px solid #dcdfe6;
  border-radius: 4px;
}
.switch-btn:hover {
  color: #ff6034;
  border-color: #ffb199;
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
@media (max-width: 1180px) {
  .dispatch-layout { --admin-aside-w: 160px; }
  .dispatch-layout .main { padding: 14px; }
}
@media (max-width: 900px) {
  .dispatch-layout { flex-direction: column; }
  .dispatch-layout .brand { display: none; }
  .dispatch-layout .aside { position: static; width: 100%; height: auto; border: 0; }
  .dispatch-layout .menu { display: flex; overflow-x: auto; border-bottom: 1px solid #edf0f4; }
  .dispatch-layout .menu :deep(.el-menu-item) { padding: 0 12px; height: 44px; }
  .dispatch-layout .menu :deep(.is-active) { background: #eff6ff; }
  .dispatch-layout .menu-badge { margin-left: 6px; }
  .dispatch-layout .header { padding: 0 12px; height: auto; min-height: 48px; gap: 6px; flex-wrap: wrap; }
  .dispatch-layout .header-right { gap: 8px; flex-wrap: wrap; }
  .dispatch-layout .main { padding: 10px; }
}
</style>
