import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { ApiError } from '../src/api/errors.js'
import { INVITE_COPY, invitePage } from './invite.mjs'
import { digest } from './media.mjs'

export const secret = () => randomBytes(12).toString('base64url')
const passName = '__Host-shop_trial'
const same = (a, b) => a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))

export const TRIAL_TEXT = {
  ended: '本轮内测已结束', wrong: '邀请码不正确，请核对本轮邀请码。', enter: '请先打开商城或后台首页输入本轮邀请码',
}
export const ACCESS_TEXT = {
  ended: '访问已关闭', wrong: '访问口令不正确，请向管理员核对。', enter: '请先打开后台首页输入访问口令',
}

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

// 内测：每轮新的邀请码，通行凭证只存在内存里，关掉本轮即全部失效。
// 线上（codeDigest + key）：长期口令只给哈希；通行凭证用密钥签名，服务重启后仍有效，换口令（同时换密钥）后全部失效。
// 个人业务账号和通行凭证分开验证，任何一个都不能充当另一个。
export function createGate({ code, codeDigest, key, expiresAt, copy = INVITE_COPY, text = TRIAL_TEXT }) {
  const plain = typeof code === 'string' && !!code
  const hashed = typeof codeDigest === 'string' && /^[a-f0-9]{64}$/.test(codeDigest)
  if (plain === hashed || (expiresAt !== null && !Number.isFinite(expiresAt))) throw new Error('内测访问参数不完整')
  if (hashed && !(typeof key === 'string' && key.length >= 32)) throw new Error('访问口令缺少签名密钥')
  const expected = hashed ? codeDigest : digest(code)
  const sign = (until, nonce) => createHmac('sha256', key).update(until + '.' + nonce).digest('hex')
  // 邀请在本轮内持续可用，单台设备的通行凭证单独过期。
  const passes = new Map()
  let closed = false
  let failures = []
  function checkOpen() {
    if (closed || (expiresAt !== null && Date.now() >= expiresAt)) throw new ApiError(403, text.ended)
  }
  function issue(until) {
    const nonce = randomBytes(hashed ? 16 : 32).toString('hex')
    if (hashed) return until + '.' + nonce + '.' + sign(until, nonce)
    if (passes.size >= 500) passes.delete(passes.keys().next().value)
    passes.set(digest(nonce), until)
    return nonce
  }
  function accepted(value) {
    if (!hashed) {
      const id = digest(value)
      if (passes.get(id) > Date.now()) return true
      passes.delete(id)
      return false
    }
    const [until, nonce, mac, extra] = value.split('.')
    if (extra !== undefined || !/^\d{13}$/.test(until || '') || !/^[a-f0-9]{32}$/.test(nonce || '') || !/^[a-f0-9]{64}$/.test(mac || '')) return false
    return same(mac, sign(until, nonce)) && Number(until) > Date.now()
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
        return sendHtml(res, invitePage('尝试过于频繁，请稍后再试。', copy), 429)
      }
      const attempt = (await form(req)).get('code')?.trim() || ''
      checkOpen()
      if (!same(expected, digest(attempt))) {
        failures.push({ at: Date.now(), ip })
        return sendHtml(res, invitePage(text.wrong, copy), 403)
      }
      const issuedAt = Date.now()
      const until = Math.min(expiresAt ?? Infinity, issuedAt + 7 * 86_400_000)
      const pass = issue(until)
      const ttl = Math.ceil((until - issuedAt) / 1000)
      res.setHeader('Set-Cookie', passName + '=' + pass + '; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=' + ttl)
      res.writeHead(303, { Location: path })
      res.end()
      return false
    }
    const cookie = (req.headers.cookie || '').split(/;\s*/).find(p => p.startsWith(passName + '='))
    if (cookie && accepted(cookie.slice(passName.length + 1))) return true
    if (entry && ['GET', 'HEAD'].includes(req.method)) return sendHtml(res, invitePage('', copy))
    throw new ApiError(403, text.enter)
  }
  return { authorize, close() { closed = true; passes.clear() } }
}
