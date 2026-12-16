import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { expect } from 'vitest'
import { startServer } from '../server/index.mjs'

// 每个客户端单独保留服务端发放的 Cookie。重启后仍用原会话访问新端口。
function browser(shop) {
  const cookies = new Map()
  async function fetchApi(path, { method = 'GET', body, headers = {} } = {}) {
    const h = new Headers()
    if (cookies.size) h.set('Cookie', [...cookies].map(([k, v]) => k + '=' + v).join('; '))
    if (method === 'POST') {
      h.set('Origin', shop.origin)
      h.set('Content-Type', 'application/json')
      if (path === '/orders/create') h.set('Idempotency-Key', randomUUID())
    }
    for (const [name, value] of Object.entries(headers)) {
      if (value == null) h.delete(name)
      else h.set(name, value)
    }
    const res = await fetch(shop.origin + '/api' + path, {
      method, headers: h, redirect: 'error', body: body === undefined ? undefined : JSON.stringify(body),
    })
    for (const cookie of res.headers.getSetCookie()) {
      const pair = cookie.split(';')[0]
      const name = pair.slice(0, pair.indexOf('='))
      const value = pair.slice(name.length + 1)
      if (value) cookies.set(name, value)
      else cookies.delete(name)
    }
    return res
  }
  async function request(path, options) {
    const response = await fetchApi(path, options)
    return { status: response.status, headers: response.headers, ...await response.json() }
  }
  async function success(path, options) {
    const result = await request(path, options)
    expect(result.code, path + ' ' + result.message).toBe(0)
    return result.data
  }
  return {
    request,
    get: (path, query) => success(query ? path + '?' + new URLSearchParams(query) : path),
    post: (path, body = {}, headers) => success(path, { method: 'POST', body, headers }),
    file: (url) => fetchApi(url.replace(/^\/api\//, '/')),
  }
}

// options 原样传给 startServer，例如注入假的 KOOK 接口。
// prepare(root) 在首次启动前调用，可以先放入旧版本的数据库，检验真实的升级路径。
export async function localShop({ prepare, ...options } = {}) {
  const temp = realpathSync(tmpdir())
  const root = mkdtempSync(join(temp, 'h5-shop-test-'))
  // 默认不读取本机环境里的 KOOK 令牌，测试不会连接真实 KOOK。
  const start = () => startServer({ root, port: 0, autoBackup: false, kook: { env: {} }, ...options })
  const cleanup = () => {
    if (dirname(realpathSync(root)) !== temp || !/^h5-shop-test-[a-zA-Z0-9]{6}$/.test(basename(root))) {
      throw new Error('临时目录不匹配，已停止清理')
    }
    rmSync(root, { recursive: true, maxRetries: 3 })
  }
  let server
  try {
    prepare?.(root)
    server = await start()
  } catch (error) {
    cleanup()
    throw error
  }
  const shop = {
    root,
    get db() { return server.db },
    get origin() { return server.origin },
    client: () => browser(shop),
    async restart() {
      await server.close()
      server = null
      server = await start()
    },
    async close() {
      try { await server?.close() } finally { cleanup() }
    },
  }
  return shop
}
