// 仅供本机多浏览器联调。所有请求共用进程内的演示数据，退出后清空。
import { fileURLToPath, pathToFileURL } from 'node:url'
import { ApiError, ERR } from '../src/api/errors.js'
import { createMemoryStorage } from '../src/mock/db.js'
import { createMockServer } from '../src/mock/server.js'

const host = '127.0.0.1'
const port = 4196
const authority = `${host}:${port}`
const origin = `http://${authority}`

async function readJson(req) {
  if (!/^application\/json(?:\s*;|$)/i.test(req.headers['content-type'] || '')) {
    throw new ApiError(415, '请使用 JSON 提交')
  }
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > 16 * 1024 * 1024) throw new ApiError(413, '请求内容过大')
    chunks.push(chunk)
  }
  let data
  try {
    data = JSON.parse(Buffer.concat(chunks).toString('utf8'))
  } catch {
    throw new ApiError(ERR.BAD_REQUEST, 'JSON 格式不正确')
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new ApiError(ERR.BAD_REQUEST, '请提交 JSON 对象')
  return data
}

export function createSharedApi({ storage = createMemoryStorage(), buildData } = {}) {
  const mock = createMockServer({ storage, buildData })
  return async (req, res, next) => {
    const { headers, method } = req
    const site = headers['sec-fetch-site']
    function reply(code, message, data = null) {
      res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
      res.end(JSON.stringify({ code, message, data }))
    }
    if (headers.host !== authority || (headers.origin !== undefined && headers.origin !== origin) ||
        (site && site !== 'same-origin' && site !== 'none')) return reply(403, '仅允许本机同源访问')
    if (!req.url.startsWith('/api/')) return next()
    const url = new URL(req.url, origin)
    const path = url.pathname.slice('/api'.length)
    if (path === '/dev/reset' || path === '/admin/dev/reset') return reply(403, '共享联调时请重启服务来重置数据')
    if (method !== 'GET' && method !== 'POST') return reply(405, '请求方式不支持')
    try {
      const input = method === 'GET' ? Object.fromEntries(url.searchParams) : await readJson(req)
      // 查询条件和表单仅作为业务参数，不能用它们指定请求者的身份。
      const token = /^Bearer ([^\s,]+)$/i.exec(headers.authorization || '')?.[1]
      reply(0, '', mock.handle(method, path, input, { token }))
    } catch (error) {
      if (error instanceof ApiError) reply(error.code, error.message)
      else reply(500, '本机联调请求失败')
    }
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.env.VITE_USE_MOCK = 'false'
  process.env.VITE_API_BASE = '/api'
  const { createServer } = await import('vite')
  const middleware = createSharedApi()
  const server = await createServer({
    root: fileURLToPath(new URL('../', import.meta.url)),
    configFile: fileURLToPath(new URL('../vite.config.js', import.meta.url)),
    cacheDir: 'node_modules/.vite-shared',
    envDir: false,
    envPrefix: ['VITE_USE_MOCK', 'VITE_API_BASE'],
    server: { host, port, strictPort: true, cors: false, ws: false, hmr: false },
    plugins: [{
      name: 'local-shared-api',
      configureServer(vite) { vite.middlewares.use(middleware) },
    }],
  })
  await server.listen()
  console.log(`本机共享联调 · ${origin}/admin.html#/b/hall`)
  console.log('请用独立浏览器或不同浏览器配置分别登录演示账号。数据只保存在本进程内，停止后清空。')
}
