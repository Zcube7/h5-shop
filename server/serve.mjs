// 线上入口（Windows 过渡机或云服务器）。只监听本机回环地址，由 cloudflared 命名隧道或 Caddy 转发 HTTPS。
// 外网请求必须来自 SHOP_PUBLIC_ORIGIN，先输访问口令，再用员工账号登录；初次建店和内测控制页一律关闭。
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { readAccess } from './access.mjs'
import { dataDir } from './database.mjs'
import { startServer } from './index.mjs'
import { ACCESS_COPY } from './invite.mjs'
import { ACCESS_TEXT, createGate } from './trial-gate.mjs'

export const DEFAULT_PORT = 4199

/** 只接受不带路径、端口和账号的 https 地址，主机名须为小写，和浏览器发来的 Host 逐字比对。 */
export function readOrigin(value) {
  const text = String(value ?? '').trim()
  let url = null
  try { url = new URL(text) } catch { /* 下面统一报错 */ }
  if (!url || url.protocol !== 'https:' || url.port || url.username || url.password || url.origin !== text.replace(/\/$/, '')) {
    throw new Error('SHOP_PUBLIC_ORIGIN 需填写网站的 HTTPS 地址（小写、不带路径），例如 https://admin.example.com')
  }
  return url.origin
}

export function readPort(value) {
  if (value == null || value === '') return DEFAULT_PORT
  const port = Number(value)
  if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error('SHOP_PORT 需为 1024～65535 之间的整数')
  return port
}

/** SHOP_ACCESS：留空或 on 时先输访问口令；off 时不用口令，直接用员工账号登录（仍只走 HTTPS）。 */
export function readAccessMode(value) {
  const v = String(value ?? '').trim().toLowerCase()
  if (v === '' || v === 'on') return true
  if (v === 'off') return false
  throw new Error('SHOP_ACCESS 只能是 on 或 off')
}

// port、autoBackup、wechat 只给测试覆盖；正式启动一律读环境变量。
export async function startServe({ root = dataDir(), env = process.env, kook, wechat, port, autoBackup = true } = {}) {
  const origin = readOrigin(env.SHOP_PUBLIC_ORIGIN)
  port ??= readPort(env.SHOP_PORT)
  let gate = null
  if (readAccessMode(env.SHOP_ACCESS)) {
    const access = readAccess(root)
    if (!access) throw new Error('还没有访问口令，请先运行 npm run access:rotate；不需要口令时设置 SHOP_ACCESS=off')
    gate = createGate({ codeDigest: access.digest, key: access.key, expiresAt: null, copy: ACCESS_COPY, text: ACCESS_TEXT })
  }
  const app = await startServer({ root, port, autoBackup, gate, secure: true, publicOrigin: () => origin, kook, wechat })
  if (!app.db.load('staff').length) {
    gate?.close()
    await app.close()
    throw new Error('店里还没有员工账号。线上不开放初次建店，请先恢复备份，或在本机用 npm run serve:local 建好管理员')
  }
  return {
    ...app, publicOrigin: origin, accessCode: !!gate,
    async close() {
      gate?.close()
      await app.close()
    },
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  startServe().then(app => {
    console.log('线上服务已启动 ' + app.publicOrigin + '/admin.html（本机监听 ' + app.origin + '）\n数据 ' + app.db.root)
    console.log(app.accessCode ? '访问口令：已开启' : '访问口令：已关闭，直接用员工账号登录')
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => app.close())
  }).catch(error => {
    console.error('启动失败', error.message)
    process.exitCode = 1
  })
}
