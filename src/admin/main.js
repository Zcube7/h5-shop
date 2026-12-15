// 管理后台入口（admin.html）。和商城是同一个项目的两个页面，共用接口层和假后端。
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'
import { REAL_BACKEND } from '@/config'
import { authApi } from './api'
import { useAuthStore } from './stores/auth'

// 组件样式由 unplugin-vue-components 按需引入；函数式调用的组件要手动引样式
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'
import 'element-plus/es/components/loading/style/css'
import './styles/admin.css'

import { loginFromQuery } from './utils/demo'

const app = createApp(App).use(createPinia())
async function restoreSession() {
  if (!REAL_BACKEND) return loginFromQuery()
  const url = new URL(window.location.href)
  if (url.searchParams.has('as')) {
    url.searchParams.delete('as')
    window.history.replaceState(window.history.state, '', url.href)
  }
  const me = await authApi.me({ silent: true, restoring: true }).catch(() => null)
  if (me) useAuthStore().set(me)
}
restoreSession().finally(() => app.use(router).mount('#app'))
