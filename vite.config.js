import { existsSync, readdirSync } from 'node:fs'
import { fileURLToPath, URL } from 'node:url'
import { defineConfig } from 'vite'
import vue from '@vitejs/plugin-vue'
import Components from 'unplugin-vue-components/vite'
import { ElementPlusResolver } from 'unplugin-vue-components/resolvers'
import { VantResolver } from '@vant/auto-import-resolver'

const here = (p) => fileURLToPath(new URL(p, import.meta.url))

// 开发时预先打包组件库每个组件的样式入口。否则第一次进某个页面时，
// Vite 发现新依赖会整页刷新一次，keep-alive 缓存的页面状态（滚动位置、已加载的商品）就丢了。
// （optimizeDeps.include 写通配符实测不生效，所以逐条列出）
function styleEntries(dir, styleFile, toEntry) {
  const abs = here(dir)
  if (!existsSync(abs)) return []
  return readdirSync(abs)
    .filter((d) => existsSync(`${abs}/${d}/${styleFile}`))
    .map(toEntry)
}
const vantStyleEntries = styleEntries('./node_modules/vant/es', 'style/index.mjs', (d) => `vant/es/${d}/style/index`)
const elStyleEntries = styleEntries(
  './node_modules/element-plus/es/components',
  'style/css.mjs',
  (d) => `element-plus/es/components/${d}/style/css`,
)

export default defineConfig(({ mode }) => ({
  define: { __LOCAL_SHOP__: JSON.stringify(mode === 'localapi') },
  // 相对路径：打包后的 dist 放到任意子目录都能打开（配合哈希路由）
  base: './',
  plugins: [
    vue(),
    // Vant 图标已经内嵌 WOFF2，删去远程备用字体，让本机版完全离线工作。
    {
      name: 'shop-local-icons',
      enforce: 'pre',
      transform(css, id) {
        if (id.endsWith('/vant/es/icon/index.css') && css.includes('data:font/woff2')) {
          return css.replace(/,url\(\/\/at\.alicdn\.com\/[^)]+\)\s*format\("woff"\)/g, '')
        }
      },
    },
    // 模板里写 <van-button> / <el-button> 就自动按需引入组件和样式
    Components({ resolvers: [VantResolver(), ElementPlusResolver()], dts: false }),
  ],
  resolve: {
    alias: { '@': here('./src') },
  },
  server: { port: 4194, strictPort: true },
  optimizeDeps: {
    include: [
      'vant/es',
      ...vantStyleEntries,
      'element-plus/es',
      'element-plus/es/locale/lang/zh-cn',
      ...elStyleEntries,
      '@element-plus/icons-vue',
      'echarts/core',
      'echarts/charts',
      'echarts/components',
      'echarts/renderers',
    ],
  },
  build: {
    // 两个页面：商城 index.html（手机）和管理后台 admin.html（电脑）
    rolldownOptions: {
      input: { index: here('./index.html'), admin: here('./admin.html') },
    },
    chunkSizeWarningLimit: 1200, // 后台的 Element Plus + ECharts 本来就大，只在后台页面加载
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.test.js'],
  },
}))
