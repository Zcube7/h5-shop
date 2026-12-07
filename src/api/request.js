// 商城所有接口的统一出口。页面只调 api/*.js，不关心数据来自假数据还是真后端。
import { showToast } from 'vant'
import { send } from './transport'

/**
 * @param {'GET'|'POST'} method
 * @param {string} path
 * @param {object} [data]
 * @param {{silent?: boolean}} [opts] silent=true 时出错不弹提示，由调用方自己处理
 */
export async function request(method, path, data, { silent = false } = {}) {
  try {
    return await send(method, path, data)
  } catch (err) {
    if (!silent) showToast(err?.message || '请求失败')
    throw err
  }
}

export const get = (path, data, opts) => request('GET', path, data, opts)
export const post = (path, data, opts) => request('POST', path, data, opts)
