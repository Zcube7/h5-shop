<script setup>
import { onBeforeUnmount, onMounted, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowDown, Goods, Menu as MenuIcon, Odometer, Picture, Setting, Shop, Tickets, User } from '@element-plus/icons-vue'
import OrderDrawer from '../views/orders/OrderDrawer.vue'
import UserDrawer from '../views/users/UserDrawer.vue'
import { authApi } from '../api'
import { useAdminStore } from '../stores/admin'
import { useAuthStore } from '../stores/auth'

const MENU = [
  { path: '/dashboard', title: '概览', icon: Odometer },
  { path: '/goods', title: '商品', icon: Goods },
  { path: '/orders', title: '订单', icon: Tickets, todo: true },
  { path: '/users', title: '用户', icon: User },
  { path: '/categories', title: '分类', icon: MenuIcon },
  { path: '/banners', title: 'Banner', icon: Picture },
  { path: '/settings', title: '设置', icon: Setting },
]

const route = useRoute()
const router = useRouter()
const auth = useAuthStore()
const admin = useAdminStore()

// 切回这个标签页时刷新待办数：商城那边可能刚下了单、申请了退款
const onFocus = () => admin.refreshTodo()

onMounted(() => {
  admin.refreshShop()
  admin.refreshTodo()
  authApi
    .me()
    .then((m) => (auth.name = m.name))
    .catch(() => {})
  window.addEventListener('focus', onFocus)
})
onBeforeUnmount(() => window.removeEventListener('focus', onFocus))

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
  if (cmd !== 'logout') return
  await authApi.logout().catch(() => {})
  auth.clear()
  router.replace({ name: 'login' })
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
        <el-menu-item v-for="m in MENU" :key="m.path" :index="m.path">
          <el-icon><component :is="m.icon" /></el-icon>
          <span>{{ m.title }}</span>
          <el-badge
            v-if="m.todo && admin.todoCount"
            :value="admin.todoCount"
            :max="99"
            class="menu-badge"
            :title="`待发货 ${admin.todo.delivering}，退款申请 ${admin.todo.refunding}`"
          />
        </el-menu-item>
      </el-menu>
    </el-aside>

    <el-container class="right">
      <el-header class="header">
        <span class="page-title">{{ route.meta.title }}</span>
        <div class="header-right">
          <el-button link type="primary" @click="openShop">打开商城</el-button>
          <el-dropdown trigger="click" @command="onCommand">
            <span class="who">
              {{ auth.name || '管理员' }}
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
</style>
