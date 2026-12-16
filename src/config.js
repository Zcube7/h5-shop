// 运行配置，统一从 .env 读取
const env = import.meta.env || {}

// 本机持久版仅访问同源 API，预览站和内存联调继续使用原来的入口。
export const REAL_BACKEND = typeof __LOCAL_SHOP__ !== 'undefined' && __LOCAL_SHOP__
export const USE_MOCK = !REAL_BACKEND && env.VITE_USE_MOCK !== 'false'
export const API_BASE = REAL_BACKEND ? '/api' : env.VITE_API_BASE || '/api'
export const PAY_MODE = env.VITE_PAY_MODE || 'mock'

// 店名的默认值；实际显示的店名在后台「设置」里改，从 /shop/info 读
export const SHOP_NAME = '玩神电竞'
/** 品牌图，文件在 public/brand，由 design/brand 的原图导出（见 design/README.md） */
export const BRAND = { logo: './brand/logo.jpg', avatar: './brand/avatar.jpg' }
