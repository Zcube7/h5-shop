// 不带界面的请求层，商城和后台共用：假数据模式直接调假后端，否则发 HTTP。
// 出错一律抛 ApiError；怎么提示（Vant 的 toast 还是 Element Plus 的消息）由各自的 request.js 决定。
import { API_BASE, REAL_BACKEND, USE_MOCK } from '@/config'
import { ApiError, ERR } from './errors'

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

let mockServer = null
async function callMock(method, path, data, { token, delay }) {
  if (!mockServer) {
    const { getMockServer } = await import('@/mock/server.js')
    mockServer = getMockServer()
  }
  await sleep(delay ?? 200 + Math.random() * 300) // 模拟网络延迟，让加载态能被看到
  // 多个演示标签页共用 localStorage。读取请求也可能结算超时订单，须一起串行执行。
  const run = () => mockServer.handle(method, path, data, { token })
  return globalThis.navigator?.locks ? navigator.locks.request('h5shop:mock', run) : run()
}

// 真后端约定：GET 参数走 query，POST 走 JSON body；返回 { code: 0, data, message }；
// 本机版使用同源 HttpOnly 会话，内存联调演示沿用 Bearer 令牌。
async function callHttp(method, path, data, { token, idempotencyKey }) {
  let url = API_BASE + path
  const init = { method, headers: {} }
  if (REAL_BACKEND) {
    init.credentials = 'same-origin'
    if (method === 'POST') init.headers['Idempotency-Key'] = idempotencyKey || crypto.randomUUID()
  } else if (token) init.headers.Authorization = `Bearer ${token}`
  if (method === 'GET') {
    const qs = new URLSearchParams()
    for (const [k, v] of Object.entries(data ?? {})) if (v !== undefined && v !== null && v !== '') qs.append(k, v)
    const s = qs.toString()
    if (s) url += `?${s}`
  } else if (data || REAL_BACKEND) {
    init.headers['Content-Type'] = 'application/json'
    init.body = JSON.stringify(data ?? {})
  }
  let res
  try {
    res = await fetch(url, init)
  } catch {
    throw new ApiError(ERR.NETWORK, '网络异常，请稍后重试')
  }
  const body = await res.json().catch(() => null)
  if (!res.ok || !body) throw new ApiError(res.status || ERR.NETWORK, body?.message || `请求失败（${res.status}）`)
  if (body.code !== 0) throw new ApiError(body.code, body.message || '请求失败')
  return body.data
}

/**
 * @param {'GET'|'POST'} method
 * @param {string} path
 * @param {object} [data]
 * @param {{token?: string, delay?: number}} [opts] token = 后台登录令牌；delay = 假数据模式的模拟延迟（毫秒）
 */
export function send(method, path, data, opts = {}) {
  return USE_MOCK ? callMock(method, path, data, opts) : callHttp(method, path, data, opts)
}
