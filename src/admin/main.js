// 管理后台入口（admin.html）。和商城是同一个项目的两个页面，共用接口层和假后端。
import { createApp } from 'vue'
import { createPinia } from 'pinia'
import App from './App.vue'
import router from './router'

// 组件样式由 unplugin-vue-components 按需引入；函数式调用的组件要手动引样式
import 'element-plus/es/components/message/style/css'
import 'element-plus/es/components/message-box/style/css'
import 'element-plus/es/components/loading/style/css'
import './styles/admin.css'

import { loginFromQuery } from './utils/demo'

const app = createApp(App).use(createPinia())
// admin.html?as=kefu1：先用这个演示账号登录，再挂载页面
loginFromQuery().finally(() => app.use(router).mount('#app'))
