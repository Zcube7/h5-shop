// 运行配置，统一从 .env 读取
const env = import.meta.env || {}

export const USE_MOCK = env.VITE_USE_MOCK !== 'false'
export const API_BASE = env.VITE_API_BASE || '/api'
export const PAY_MODE = env.VITE_PAY_MODE || 'mock'

// 店名的默认值；实际显示的店名在后台「设置」里改，从 /shop/info 读
export const SHOP_NAME = '小店'
