import { spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createServer } from 'node:http'
import { join, resolve } from 'node:path'
import { pathToFileURL } from 'node:url'
import { createInterface } from 'node:readline'
import { homedir } from 'node:os'
import { ApiError } from '../src/api/errors.js'
import { createApi } from './api.mjs'
import { valid } from './auth.mjs'
import { dataDir, project } from './database.mjs'
import { shopHandler, startServer } from './index.mjs'
import { prepareTrial } from './trial-data.mjs'
import { createGate, form, secret, sendHtml } from './trial-gate.mjs'
import { trialPanel } from './trial-panel.mjs'

const local = join(process.env.LOCALAPPDATA || homedir(), 'Zcube7')
const portable = join(local, 'tools', 'cloudflared.exe')
const binary = () => process.env.SHOP_CLOUDFLARED || (existsSync(portable) ? portable : 'cloudflared')
const originPattern = /https:\/\/[a-z0-9-]+\.trycloudflare\.com(?=[\s/|]|$)/i

// 固定目标为本次新建的受保护监听器。绝不把 4197、4198 或用户提供的任意端口传给隧道。
function openCloudflare(port, onReady, onExit) {
  const env = Object.fromEntries(Object.entries(process.env).filter(([name]) =>
    !/^(TUNNEL_|CLOUDFLARED_|SHOP_|QUICK_TUNNEL|NO_AUTOUPDATE)/i.test(name)))
  const child = spawn(binary(), ['tunnel', '--no-autoupdate', '--protocol', 'http2', '--url', 'http://127.0.0.1:' + port], {
    windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'], env,
  })
  let address, connected = false, announced = false, reason = ''
  const read = line => {
    const match = line.match(originPattern)
    if (match) address = match[0].toLowerCase()
    if (line.includes('Registered tunnel connection')) connected = true
    if (connected && address && !announced) {
      announced = true
      onReady(address)
    }
    if (line.includes('ERR') && !connected) reason = 'Cloudflare 连接失败，请检查网络后重试'
  }
  for (const input of [child.stdout, child.stderr]) createInterface({ input }).on('line', read)
  child.once('error', err => { reason = err.code === 'ENOENT' ? '未找到 cloudflared，请按 README 安装' : '无法启动 cloudflared' })
  child.once('close', () => onExit(reason || '隧道已关闭'))
  return () => child.kill()
}

export async function startTrial({ sourceRoot = dataDir(), root = join(local, 'h5-shop-trial'), initialPasswords,
  port = 4198, connect = openCloudflare, lifetime = null, boosters = process.env.SHOP_TRIAL_BOOSTERS } = {}) {
  // null 表示由店主手动停止。拒绝会被 Node 的定时器截断或溢出的时长。
  if (lifetime !== null && (!Number.isSafeInteger(lifetime) || lifetime < 1 || lifetime > 2_147_483_647)) {
    throw new Error('内测时长必须是有效的正整数毫秒数或 null')
  }
  if (!existsSync(join(project, 'dist-local', 'admin.html'))) throw new Error('请先运行 npm run build:local')
  const accounts = prepareTrial({ sourceRoot, root, boosters })
  let current = null, status = '暂未开启公网访问', closing = false
  const nonce = secret()
  // KOOK 卡片里的链接只用本轮隧道地址。隧道没连上时卡片不带链接。
  const app = await startServer({ root, port, panel, publicOrigin: () => current?.origin || null })
  const { db } = app
  const staff = db.load('staff')
  const initial = new Map(staff.map(s => [s.username, s.passwordHash]))
  // 仅本机进程交接时可传入旧控制台仍在展示的临时密码。普通重启不恢复任何密码。
  if (!accounts.length && initialPasswords instanceof Map) {
    for (const { username, name, role, status, mustChangePassword, passwordHash } of staff) {
      const password = initialPasswords.get(username)
      if (status === 'active' && mustChangePassword && password && valid(password, passwordHash)) {
        accounts.push({ username, name, role, password })
      }
    }
    initialPasswords.clear()
  }
  const url = app.origin + '/_trial'

  function stop(round, message) {
    if (!round || round !== current) return
    current = null
    status = message
    round.gate.close()
    clearTimeout(round.timeout)
    clearTimeout(round.expiry)
    round.listener.close()
    round.listener.closeAllConnections()
    round.disconnect?.()
    console.log(message)
  }

  async function start() {
    if (current || closing) throw new ApiError(409, '内测已在运行或正在关闭')
    // 即便启动脚本参数错误，也必须确认库标记。只有内测库允许被转发。
    if (!db.sql.prepare('SELECT 1 FROM trial_info WHERE version=1').get()) throw new Error('缺少独立内测库标识')
    const round = { code: secret(), expiresAt: lifetime === null ? null : Date.now() + lifetime, origin: '' }
    current = round
    status = '正在建立外网连接，请稍后刷新本页'
    round.gate = createGate(round)
    round.listener = createServer(shopHandler(createApi(db), () => round.origin, { gate: round.gate }))
    const end = reason => stop(round, reason)
    try {
      await new Promise((ready, fail) => {
        round.listener.once('error', fail)
        round.listener.listen(0, '127.0.0.1', ready)
      })
      if (current !== round) return
      round.timeout = setTimeout(() => end('连接超时，可重新开启内测'), 90000)
      if (round.expiresAt !== null) {
        round.expiry = setTimeout(() => end('本轮内测到期，外网访问已关闭'), Math.max(1, round.expiresAt - Date.now()))
      }
      round.disconnect = connect(round.listener.address().port, origin => {
        if (current !== round) return
        if (origin.match(originPattern)?.[0] !== origin) return end('内测域名不符合要求')
        clearTimeout(round.timeout)
        round.origin = origin
        status = '已连接。首次打开可能需要等待域名生效。'
        console.log('隧道已连接，访问本机控制页查看邀请信息。')
      }, end)
    } catch {
      end('无法启动内测隧道，请确认客户端和网络')
    }
  }

  // 这个处理函数仅挂在本机端口。临时密码只在当前进程内可见，不写入文件或日志。
  async function panel(req, res, address) {
    const path = address.pathname
    if (req.method === 'POST' && ['/_trial/start', '/_trial/stop'].includes(path)) {
      if ((await form(req)).get('nonce') !== nonce) throw new ApiError(403, '请刷新控制页后重试')
      if (path.endsWith('/stop')) stop(current, '外网访问已关闭，内测数据保留在本机')
      else await start()
      res.writeHead(303, { Location: '/_trial' })
      return res.end()
    }
    if (req.method !== 'GET' || path !== '/_trial') throw new ApiError(404, '页面不存在')
    const live = db.load('staff')
    for (const account of accounts) {
      const staff = live.find(s => s.username === account.username)
      if (!staff?.mustChangePassword || staff.passwordHash !== initial.get(account.username)) account.password = ''
    }
    sendHtml(res, trialPanel({
      accounts, nonce, localOrigin: app.origin, status, running: !!current,
      origin: current?.origin, code: current?.code, expiresAt: current?.expiresAt,
    }))
  }
  await start()
  return {
    origin: app.origin, url,
    async close() {
      closing = true
      stop(current, '内测服务关闭')
      await app.close()
    },
  }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  startTrial().then(trial => {
    console.log('内测控制页（仅限本机，请勿转发） ' + trial.url)
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => trial.close())
  }).catch(error => {
    console.error('内测启动失败', error.message)
    process.exitCode = 1
  })
}
