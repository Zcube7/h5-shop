<script setup>
import { computed, onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowDown, Shop, Switch } from '@element-plus/icons-vue'
import { USE_MOCK } from '@/config'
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
const badgeTitle = (m) =>
  m.todo === 'work' ? `待派单 ${admin.todo.dispatching}，待确认 ${admin.todo.confirming}` : `待发货 ${admin.todo.delivering}，退款申请 ${admin.todo.refunding}`

// 待办数：切回这个标签页时、以及每 15 秒刷新一次（别的标签页可能刚派了单、报了单）
const onFocus = () => admin.refreshTodo()
let timer = 0

onMounted(() => {
  admin.refreshShop()
  admin.refreshTodo()
  window.addEventListener('focus', onFocus)
  timer = window.setInterval(() => {
    if (!document.hidden) admin.refreshTodo()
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
  if (cmd === 'logout') {
    await authApi.logout().catch(() => {})
    auth.clear()
    router.replace({ name: 'login' })
  } else if (cmd.startsWith('as:')) {
    switchTo(cmd.slice(3)).catch(() => {})
  }
}
</script>

<template>
  <el-container class="layout">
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
          <el-dropdown v-if="USE_MOCK" trigger="click" @command="onCommand">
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
              {{ auth.name }}
              <el-icon><ArrowDown /></el-icon>
            </span>
            <template #dropdown>
              <el-dropdown-menu>
                <el-dropdown-item command="logout">退出登录</el-dropdown-item>
              </el-dropdown-menu>
            </template>
          </el-dropdown>
        </div>
      </el-header>
      <el-main class="main">
        <router-view />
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
</style>
