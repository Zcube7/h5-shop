// 接口层的核心逻辑。不直接调用 wx / uni，所以仓库里的测试可以拿它连真实后端跑（tests/mp-client.test.js）。
//   request({ url, method, data, header }) → Promise<{ statusCode, data }>   发一次 HTTP 请求
//   getCode() → Promise<string>                                             拿一次微信登录码（wx.login）
//   storage { get(), set(token) }                                           保存登录令牌
//   onState(state | null)                                                   身份状态变了（登录、绑定、解绑、退出）
export class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

export function createClient({ base, request, getCode, storage, onState = () => {} }) {
  let token = storage.get() || ''
  let pending = null

  async function call(method, path, data, { key, auth = true } = {}) {
    const header = { 'Content-Type': 'application/json' }
    if (auth && token) header.Authorization = 'Bearer ' + token
    if (key) header['Idempotency-Key'] = key
    let response
    try {
      // 后端只收 JSON：POST 没有内容时也要发一个空对象。
      response = await request({ url: base + '/api' + path, method, data: method === 'POST' ? data ?? {} : data, header })
    } catch {
      throw new ApiError(0, '网络不太好，请稍后再试')
    }
    const body = response?.data
    if (!body || typeof body !== 'object' || typeof body.code !== 'number') throw new ApiError(response?.statusCode || 0, '服务暂时不可用，请稍后再试')
    if (body.code !== 0) throw new ApiError(body.code, body.message || '操作未成功')
    return body.data
  }

  /** 用微信登录码换令牌，返回这个微信当前的身份状态。同时发起的多次调用共用同一次登录。 */
  function login() {
    pending ||= (async () => {
      try {
        let code
        try {
          code = await getCode()
        } catch {
          throw new ApiError(0, '微信登录没有成功，请稍后再试')
        }
        const { token: fresh, expires, ...state } = await call('POST', '/mp/login', { code }, { auth: false })
        token = fresh
        storage.set(token)
        onState(state)
        return state
      } finally {
        pending = null
      }
    })()
    return pending
  }

  // 令牌失效（401）时悄悄重新登录一次再重试。401 表示请求没有被执行，重发是安全的。
  // 重试后仍是 401，说明这个微信没有对应的身份，交给页面去引导绑定。
  async function send(method, path, data, options) {
    if (!token) await login()
    const used = token
    try {
      return await call(method, path, data, options)
    } catch (error) {
      if (error.code !== 401) throw error
      // 同时发出的其他请求可能已经换过令牌，那就直接用新的重试，不重复登录。
      if (token === used) await login()
      return call(method, path, data, options)
    }
  }

  async function change(path, body) {
    const { id, ...state } = await send('POST', path, body)
    onState(state)
    return state
  }

  return {
    login,
    get: (path, query) => send('GET', path, query),
    post: (path, body = {}, options) => send('POST', path, body, options),
    bindStaff: (username, password) => change('/mp/bind/staff', { username, password }),
    bindBuyer: (code) => change('/mp/bind/buyer', { code }),
    unbind: (realm) => change('/mp/unbind', { realm }),
    /** 退出登录：交还令牌。之后不会自动登录，直到再次调用 login()。 */
    async logout() {
      try {
        if (token) await call('POST', '/mp/logout')
      } catch { /* 令牌已经失效也算退出成功 */ } finally {
        token = ''
        storage.set('')
        onState(null)
      }
    },
    /** 下载报单截图等需要登录才能看的图片时带上的请求头。 */
    authHeader: () => (token ? { Authorization: 'Bearer ' + token } : {}),
  }
}
