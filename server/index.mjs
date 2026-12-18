import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { extname, join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { ApiError } from '../src/api/errors.js'
import { createApi } from './api.mjs'
import { dataDir, openDatabase, project } from './database.mjs'
import { createKookBot } from './kook.mjs'
import { acquireLock, backupBeforeUpgrade, scheduleBackups } from './maintenance.mjs'

// Local-only operation. Never bind to all interfaces, even when an environment variable is set.
process.env.TZ = 'Asia/Shanghai'
const host = '127.0.0.1'
const mime = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.woff2': 'font/woff2', '.png': 'image/png', '.webp': 'image/webp', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.svg': 'image/svg+xml',
}

function cookies(header, prefix) {
  const pairs = (header || '').split(/;\s*/).filter(pair => pair.startsWith(prefix))
  return Object.fromEntries(pairs.map(pair => pair.slice(prefix.length).split('=')).filter(([name]) => /^shop_(buyer|staff)$/.test(name)))
}

async function payload(req, path) {
  if (!/^application\/json(;|$)/i.test(req.headers['content-type'] || '')) throw new ApiError(415, '请使用 JSON 提交')
  const limit = /^\/(auth\/|mp\/|admin\/(setup|login|me\/password))/.test(path) ? 4096 : 16 * 1024 * 1024
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw new ApiError(413, '提交内容过大')
    chunks.push(chunk)
  }
  try {
    const value = JSON.parse(Buffer.concat(chunks).toString('utf8'))
    if (value && typeof value === 'object' && !Array.isArray(value)) return value
  } catch { /* 非 JSON */ }
  throw new ApiError(400, '请求格式错误')
}

function send(res, code, message, data = null) {
  res.writeHead(code || 200, { 'Content-Type': 'application/json; charset=utf-8' })
  res.end(JSON.stringify({ code, message, data }))
}

const CSP = "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https://img.kookapp.cn; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'"

// 商城关闭时首页只显示这一页，不加载商城脚本。员工从后台入口进入。
const CLOSED_PAGE = `<!doctype html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
  <meta name="robots" content="noindex,nofollow">
  <title>商城暂未开放</title>
  <style>
    body { margin: 0; min-height: 100vh; display: grid; place-items: center; padding: 20px;
      font: 15px/1.6 system-ui, "PingFang SC", "Microsoft YaHei", sans-serif; color: #2b2030; background: #fbf4f8; }
    main { width: min(100%, 380px); padding: 32px 28px; border-radius: 20px; background: #fff; box-shadow: 0 16px 50px #8a2f6014; text-align: center; }
    h1 { margin: 0 0 8px; font-size: 22px; }
    p { margin: 0; color: #6b5f70; }
    a { display: inline-block; margin-top: 22px; color: #c2337a; font-size: 14px; }
  </style>
</head>
<body>
  <main>
    <h1>商城暂未开放</h1>
    <p>如需预约陪玩，请联系客服。</p>
    <a href="/admin.html">员工入口</a>
  </main>
</body>
</html>`

// Vite 构建产物的文件名带内容哈希（如 admin-DiHCWM6I.js），内容一变文件名就变，可以放心让浏览器长期缓存。
// 页面入口 html、brand/products/vip 等原样拷贝的文件没有哈希，仍然每次重新取。
const HASHED_ASSET = /^\/assets\/[\w.-]+-[\w-]{8}\.[a-z0-9]+$/
const ASSET_CACHE = 'private, max-age=31536000, immutable'

async function page(req, res, pathname, closed = false) {
  const file = pathname === '/' ? '/index.html' : pathname
  if (!/^\/(?:(?:index|admin)\.html|(?:assets|brand|products|vip)\/(?:[\w-]+\/)*[\w.-]+\.[a-z0-9]+)$/.test(file) || !mime[extname(file)]) {
    throw new ApiError(404, '文件不存在')
  }
  if (closed && file === '/index.html') {
    res.setHeader('Content-Type', mime['.html'])
    res.setHeader('Content-Security-Policy', CSP)
    return res.end(req.method === 'HEAD' ? undefined : CLOSED_PAGE)
  }
  const data = await readFile(join(project, 'dist-local', file)).catch(e => {
    if (e.code === 'ENOENT') throw new ApiError(404, '文件不存在，请先执行 npm run build:local')
    throw e
  })
  res.setHeader('Content-Type', mime[extname(file)])
  res.setHeader('Content-Security-Policy', CSP)
  if (HASHED_ASSET.test(file)) res.setHeader('Cache-Control', ASSET_CACHE)
  res.end(req.method === 'HEAD' ? undefined : data)
}

// 本机和隧道使用不同的监听端口。每一端只认自己的固定来源，转发头不能提升访问权限。
// secure：线上 HTTPS 模式（隧道或 Caddy 转发）。gate 是可选的访问口令，开着时也一定是 HTTPS 模式。
export function shopHandler(api, getOrigin, { gate, panel, secure = false } = {}) {
  const https = !!(gate || secure)
  const prefix = https ? '__Host-' : panel ? 'trial_' : ''
  return async (req, res) => {
    res.setHeader('Cache-Control', 'no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.setHeader('Cross-Origin-Resource-Policy', 'same-origin')
    res.setHeader('Referrer-Policy', 'no-referrer')
    try {
      const origin = getOrigin()
      if (!['GET', 'POST', 'HEAD'].includes(req.method)) throw new ApiError(405, '不支持的请求方式')
      const denied = () => new ApiError(403, https ? '请从网站的 HTTPS 地址访问' : '请从本机商城或管理后台访问')
      // 域名和 HTTPS 对所有来路都检查，小程序也不例外。
      if (!origin || (https ? 'https://' : 'http://') + req.headers.host !== origin
        || (https && req.headers['x-forwarded-proto'] !== 'https')) throw denied()
      let url
      try { url = new URL(req.url, origin) } catch { throw new ApiError(403, '无效地址') }
      if (url.origin !== origin) throw new ApiError(403, '无效地址')
      const path = url.pathname.startsWith('/api/') ? url.pathname.slice(4) : null
      // 小程序通道：wx.request 不带 Cookie 和 Origin，身份只认 Authorization 里的令牌。这类请求不读 Cookie，所以不需要同源校验；
      // 浏览器里的其他网站加不上这个请求头，也发不出 JSON（都会先被预检拦下）。
      const mp = path !== null && !!api.mp && (path.startsWith('/mp/') || req.headers.authorization !== undefined)
      const site = req.headers['sec-fetch-site']
      const crossSite = !!site && !['same-origin', 'none'].includes(site)
      const crossOrigin = !!req.headers.origin && req.headers.origin !== origin
      // 图片允许被别处引用（小程序的图片组件、开发者工具），但一律按未登录处理：只拿得到商品图、头像等公开图片，拿不到报单截图。
      const image = req.method !== 'POST' && /^\/(?:(?:brand|products|vip)\/|api\/files\/)/.test(url.pathname)
      const anonymous = image && !mp && (crossSite || crossOrigin)
      const entry = req.method === 'GET' && req.headers['sec-fetch-mode'] === 'navigate' && path === null
      if (!mp && !anonymous && ((!entry && crossSite) || crossOrigin || (req.method === 'POST' && req.headers.origin !== origin))) throw denied()
      if (panel && url.pathname.startsWith('/_trial')) return await panel(req, res, url)
      if (mp && gate) throw new ApiError(403, '已开启访问口令，小程序暂不可用')
      if (gate && !await gate.authorize(req, res, url)) return
      if (https && !gate) {
        // 不用访问口令时，同样关掉内测控制页和初次建店，并且不让搜索引擎收录。
        res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
        if (url.pathname.startsWith('/_trial') || (url.pathname === '/api/admin/setup' && req.method !== 'GET')) {
          throw new ApiError(403, '此功能仅限本机使用')
        }
      }
      if (path === null) {
        if (req.method === 'POST') throw new ApiError(405, '请求方式错误')
        if (image) res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
        return await page(req, res, url.pathname, api.shopOpen?.() === false)
      }
      const input = req.method === 'POST' ? await payload(req, path) : Object.fromEntries(url.searchParams)
      const key = req.headers['idempotency-key']
      let context = { cookies: anonymous ? {} : cookies(req.headers.cookie, prefix), key }
      if (mp) {
        const token = /^Bearer (mp\.[0-9a-f]{64})$/.exec(req.headers.authorization ?? '')?.[1]
        if (req.headers.authorization !== undefined && !token) throw new ApiError(401, '请先登录')
        // 向微信换身份是网络调用，要在进入数据库事务之前做完。
        const openid = req.method === 'POST' && path === '/mp/login' ? await api.mp.exchange(input.code) : undefined
        context = { via: 'mp', token, openid, key }
      }
      const result = api(req.method, path, input, context)
      if (result.file) {
        if (result.file.open) res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin')
        res.setHeader('Content-Type', result.file.mime)
        return res.end(result.file.data)
      }
      if (result.cookie && !mp) {
        const cookie = https ? result.cookie.replace('Path=/api;', 'Path=/; Secure;') : result.cookie
        res.setHeader('Set-Cookie', prefix + cookie)
      }
      const data = result.after ? await result.after() : result.data
      send(res, 0, '', data)
    } catch (error) {
      if (error instanceof ApiError) send(res, error.code, error.message)
      else {
        console.error('服务处理失败', error.code || error.name, error.stack?.split('\n').slice(1, 4).join('\n'))
        send(res, 500, '操作未成功，请稍后重试')
      }
    }
  }
}

// publicOrigin：外部能打开的地址（内测隧道或线上域名），KOOK 卡片用它生成链接。本机版没有，卡片不带链接。
// secure：线上模式。监听地址仍是本机回环，只接受转发来的 HTTPS 请求；gate 是可选的访问口令。
// wechat：小程序通道的选项，测试用它注入假的微信登录接口。
export async function startServer({ root = dataDir(), port = 4197, autoBackup = true, panel, publicOrigin, gate, secure = false, kook = {}, wechat } = {}) {
  const unlock = acquireLock(root)
  let db, stopBackup, origin
  try {
    backupBeforeUpgrade(root)
    db = openDatabase(root)
    const api = createApi(db, { wechat })
    db.kook = createKookBot({ db, api, publicOrigin, ...kook })
    const server = createServer(gate || secure ? shopHandler(api, publicOrigin, { gate, secure: true }) : shopHandler(api, () => origin, { panel }))
    if (autoBackup) stopBackup = scheduleBackups(db)
    await new Promise((ok, fail) => {
      server.once('error', fail)
      server.listen(port, host, ok)
    })
    origin = 'http://' + host + ':' + server.address().port
    return {
      db, origin, routes: api.routes,
      async close() {
        stopBackup?.()
        db.kook?.close()
        await new Promise(done => server.close(done))
        try { db.close() } finally { unlock() }
      },
    }
  } catch (e) {
    stopBackup?.()
    db?.kook?.close()
    try { db?.close() } finally { unlock() }
    throw e
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  startServer().then(shop => {
    console.log('商城 ' + shop.origin + '/\n后台 ' + shop.origin + '/admin.html\n数据 ' + shop.db.root)
    if (!shop.db.load('staff').length) console.log('首次使用，请打开后台创建店主账号。')
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => shop.close())
  }).catch(error => {
    console.error('启动失败', error.message)
    process.exitCode = 1
  })
}
