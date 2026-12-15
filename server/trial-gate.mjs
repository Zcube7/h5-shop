import { randomBytes, timingSafeEqual } from 'node:crypto'
import { ApiError } from '../src/api/errors.js'
import { invitePage } from './invite.mjs'
import { digest } from './media.mjs'

export const secret = () => randomBytes(12).toString('base64url')
const passName = '__Host-shop_trial'
const equal = (a, b) => timingSafeEqual(Buffer.from(digest(a)), Buffer.from(digest(b)))

export async function form(req) {
  if (!/^application\/x-www-form-urlencoded(?:;|$)/i.test(req.headers['content-type'] || '')) {
    throw new ApiError(415, '请使用页面表单提交')
  }
  let data = ''
  for await (const chunk of req) {
    data += chunk.toString('utf8')
    if (data.length > 1024) throw new ApiError(413, '表单内容过长')
  }
  return new URLSearchParams(data)
}

export function sendHtml(res, html, status = 200) {
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Referrer-Policy': 'same-origin',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
    'X-Frame-Options': 'DENY',
    'Cache-Control': 'private, no-store',
    'X-Robots-Tag': 'noindex, nofollow, noarchive',
  })
  res.end(html)
  return false
}

// 每轮都使用新的邀请凭证。个人业务账号和通行凭证分开验证，任何一个都不能充当另一个。
export function createGate({ code, expiresAt }) {
  if (typeof code !== 'string' || !code || (expiresAt !== null && !Number.isFinite(expiresAt))) {
    throw new Error('内测访问参数不完整')
  }
  // 邀请在本轮内持续可用，单台设备的通行凭证单独过期。
  const passes = new Map()
  let closed = false
  let failures = []
  function checkOpen() {
    if (closed || (expiresAt !== null && Date.now() >= expiresAt)) throw new ApiError(403, '本轮内测已结束')
  }
  async function authorize(req, res, url) {
    res.setHeader('X-Robots-Tag', 'noindex, nofollow, noarchive')
    res.setHeader('CDN-Cache-Control', 'no-store')
    res.setHeader('Cloudflare-CDN-Cache-Control', 'no-store')
    checkOpen()
    const path = url.pathname
    if (path.startsWith('/_trial') || (path === '/api/admin/setup' && req.method !== 'GET')) {
      throw new ApiError(403, '此功能仅限本机使用')
    }
    const entry = ['/', '/index.html', '/admin.html'].includes(path)
    if (entry && req.method === 'POST') {
      const now = Date.now()
      failures = failures.filter(f => now - f.at < 60000)
      const ip = req.headers['cf-connecting-ip'] || req.socket.remoteAddress
      if (failures.length >= 100 || failures.filter(f => f.ip === ip).length >= 8) {
        return sendHtml(res, invitePage('尝试过于频繁，请稍后再试。'), 429)
      }
      const attempt = (await form(req)).get('code')?.trim() || ''
      checkOpen()
      if (!equal(code, attempt)) {
        failures.push({ at: Date.now(), ip })
        return sendHtml(res, invitePage('邀请码不正确，请核对本轮邀请码。'), 403)
      }
      const pass = randomBytes(32).toString('hex')
      const issuedAt = Date.now()
      const until = Math.min(expiresAt ?? Infinity, issuedAt + 7 * 86_400_000)
      if (passes.size >= 500) passes.delete(passes.keys().next().value)
      passes.set(digest(pass), until)
      const ttl = Math.ceil((until - issuedAt) / 1000)
      res.setHeader('Set-Cookie', passName + '=' + pass + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + ttl)
      res.writeHead(303, { Location: path })
      res.end()
      return false
    }
    const cookie = (req.headers.cookie || '').split(/;\s*/).find(p => p.startsWith(passName + '='))
    if (cookie) {
      const id = digest(cookie.slice(passName.length + 1))
      if (passes.get(id) > Date.now()) return true
      passes.delete(id)
    }
    if (entry && ['GET', 'HEAD'].includes(req.method)) return sendHtml(res, invitePage())
    throw new ApiError(403, '请先打开商城或后台首页输入本轮邀请码')
  }
  return { authorize, close() { closed = true; passes.clear() } }
}
