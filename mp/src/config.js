// 后端地址。开发时连本机的 npm run serve:local，并在微信开发者工具里勾选「不校验合法域名」。
// 发布版必须换成已备案、并已在小程序后台登记的 HTTPS 域名：构建时用环境变量 VITE_API_BASE 指定。
// #ifndef H5
export const API_BASE = import.meta.env.VITE_API_BASE || 'http://127.0.0.1:4197'
// #endif
// #ifdef H5
// 浏览器预览（npm run dev:h5）：请求发给预览页自己，由开发服务器转给预览后端，见 vite.config.js。
export const API_BASE = ''
// #endif
