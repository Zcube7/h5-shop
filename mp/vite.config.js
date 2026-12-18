import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import uni from '@dcloudio/vite-plugin-uni'

// 只在浏览器预览（npm run dev:h5）时用到：把接口和商品图等静态图片转给预览后端（npm run preview:api，见 scripts/preview-api.mjs）。
const preview = { target: 'http://127.0.0.1:4297', changeOrigin: true }

// @shared 指向仓库根目录的 src/：和 H5、后台共用订单状态、金额换算等纯 JS 规则。
// 只引用不依赖浏览器和界面库的模块（src/constants/*、src/utils/money.js 这一类）。
export default defineConfig({
  plugins: [uni()],
  resolve: { alias: { '@shared': fileURLToPath(new URL('../src', import.meta.url)) } },
  server: { proxy: { '/api': preview, '/products': preview, '/brand': preview, '/vip': preview } },
})
