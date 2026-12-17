// 后台接口出口：路径自动加 /admin 前缀、带登录令牌；出错用 Element Plus 的消息提示，
// 收到 401（没登录 / 登录过期）就清掉登录状态、跳回登录页。
import { ElMessage } from 'element-plus'
import { send } from '@/api/transport'
import { REAL_BACKEND } from '@/config'
import router from '../router'
import { useAuthStore } from '../stores/auth'

let redirecting = false

/**
 * @param {'GET'|'POST'} method
 * @param {string} path 不带 /admin 前缀，比如 '/goods/list'
 * @param {object} [data]
 * @param {{silent?: boolean, restoring?: boolean, idempotencyKey?: string}} [opts] 首次恢复 Cookie 会话时由路由守卫处理跳转。
 *   idempotencyKey：网络中断后原样重试时沿用同一个请求编号，服务端据此去重（例如代客下单）。
 */
export async function request(method, path, data, { silent = false, restoring = false, idempotencyKey } = {}) {
  const auth = useAuthStore()
  try {
    return await send(method, `/admin${path}`, data, REAL_BACKEND ? { idempotencyKey } : { token: auth.token, delay: 100 + Math.random() * 200 })
  } catch (err) {
    if (err?.code === 401 && path !== '/login' && !restoring) {
      auth.clear()
      const current = router.currentRoute.value
      if (current.name !== 'login' && !redirecting) {
        redirecting = true
        ElMessage.warning(err.message || '请重新登录')
        router.replace({ name: 'login', query: { redirect: current.fullPath } }).finally(() => {
          redirecting = false
        })
      }
      throw err
    }
    // 登录与改密表单会持续显示等待时间，避免再弹相同的错误。
    const inline = REAL_BACKEND && err?.code === 429 && (path === '/login' || path === '/me/password')
    if (!silent && !inline) ElMessage.error(err?.message || '请求失败')
    throw err
  }
}

export const get = (path, data, opts) => request('GET', path, data, opts)
export const post = (path, data, opts) => request('POST', path, data, opts)
