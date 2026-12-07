// 接口错误。真后端约定返回 { code, message, data }，code !== 0 即失败
export class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.name = 'ApiError'
    this.code = code
  }
}

export const ERR = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401, // 后台没登录或登录过期
  FORBIDDEN: 403, // 账号被限制下单
  NOT_FOUND: 404,
  STATE: 409, // 当前状态不允许这个操作（订单状态、库存、上下架）
  STORAGE: 507, // 假数据模式下浏览器本地存储写满
  NETWORK: -1,
}
