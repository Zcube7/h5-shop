// KOOK WebSocket 网关客户端。本机主动连出，不开放任何入站端口。
// 处理卡片点击、新人进服和本人私聊的工作台命令。普通聊天内容不转发、不保存。
export const KOOK_API = 'https://www.kookapp.cn/api/v3'

const HELLO_MS = 6000
const PING_MS = 30000
const PONG_MS = 6000
const MAX_RETRY_MS = 60000
const AUTH_RETRY_MS = 5 * 60000

export function createGateway({ token, fetch, WebSocket, onClick, onJoin, onWorkbench, onStatus = () => {}, log = console, timers = globalThis, debug = false }) {
  const { setTimeout, clearTimeout, setInterval, clearInterval } = timers
  let ws = null, sn = 0, retry = 0, stopped = false
  let helloTimer, pongTimer, pingTimer, waitTimer

  function clear() {
    clearTimeout(helloTimer)
    clearTimeout(pongTimer)
    clearInterval(pingTimer)
    helloTimer = pongTimer = pingTimer = null
  }

  function schedule(ms) {
    clear()
    if (stopped) return
    clearTimeout(waitTimer)
    const delay = ms ?? Math.min(MAX_RETRY_MS, 2000 * 2 ** retry++)
    onStatus(ms === AUTH_RETRY_MS ? 'unauthorized' : 'retrying')
    waitTimer = setTimeout(connect, delay)
  }

  async function connect() {
    if (stopped) return
    onStatus('connecting')
    try {
      const res = await fetch(KOOK_API + '/gateway/index?compress=0', {
        headers: { Authorization: 'Bot ' + token }, signal: AbortSignal.timeout(15000),
      })
      const json = await res.json().catch(() => ({}))
      if (res.status === 401 || res.status === 403 || [401, 403, 40100, 40101, 40102, 40103].includes(json.code)) {
        log.error('KOOK 机器人令牌无效或已被重置，5 分钟后重试')
        return schedule(AUTH_RETRY_MS)
      }
      if (json.code !== 0 || typeof json.data?.url !== 'string' || !json.data.url.startsWith('wss://')) {
        throw new Error('获取连接地址失败 ' + (json.code ?? res.status))
      }
      if (!stopped) open(json.data.url)
    } catch (error) {
      log.warn('KOOK 连接失败，稍后重试：' + error.message)
      schedule()
    }
  }

  function open(url) {
    if (debug) {
      const u = new URL(url)
      log.info('KOOK 连接', u.host + u.pathname, [...u.searchParams.keys()].filter((k) => k !== 'token').map((k) => k + '=' + u.searchParams.get(k)).join('&'))
    }
    // 每次都是新会话（不做断点续传），序号从头计。沿用旧序号会让心跳带上错误的 sn，新事件的序号也记不上。
    sn = 0
    const socket = new WebSocket(url)
    // Node 自带的 WebSocket 默认把二进制帧交成 Blob，改成 ArrayBuffer 才能同步解析。
    socket.binaryType = 'arraybuffer'
    ws = socket
    helloTimer = setTimeout(() => socket.close(), HELLO_MS)
    socket.onmessage = (event) => {
      if (socket !== ws) return
      let msg
      if (debug && typeof event.data !== 'string') log.info('KOOK 收到二进制帧', Object.prototype.toString.call(event.data))
      const text = typeof event.data === 'string' ? event.data : Buffer.from(event.data).toString('utf8')
      try { msg = JSON.parse(text) } catch {
        if (debug) log.warn('KOOK 帧无法解析', text.length, JSON.stringify(text.slice(0, 12)))
        return
      }
      if (debug && msg?.s !== 0) log.info('KOOK 帧', JSON.stringify({ s: msg?.s, code: msg?.d?.code, sn: msg?.sn }))
      receive(socket, msg)
    }
    socket.onclose = (event) => {
      if (debug) log.info('KOOK 连接关闭', event?.code, event?.reason || '')
      if (socket !== ws) return
      ws = null
      schedule()
    }
    socket.onerror = () => {}
  }

  function receive(socket, msg) {
    switch (msg?.s) {
      case 1: // HELLO
        clearTimeout(helloTimer)
        if (msg.d?.code !== 0) {
          log.error('KOOK 拒绝连接，代码 ' + msg.d?.code)
          ws = null
          socket.close()
          return schedule([40103, 40101, 40102].includes(msg.d?.code) ? AUTH_RETRY_MS : undefined)
        }
        retry = 0
        onStatus('online')
        pingTimer = setInterval(() => {
          socket.send(JSON.stringify({ s: 2, sn }))
          clearTimeout(pongTimer)
          pongTimer = setTimeout(() => socket.close(), PONG_MS)
        }, PING_MS)
        return
      case 0: // 事件
        if (Number.isInteger(msg.sn) && msg.sn > sn) sn = msg.sn
        // SHOP_KOOK_DEBUG=1 时只记录事件类型，不记录消息内容。
        if (debug) log.info('KOOK 事件', JSON.stringify({ sn: msg.sn, type: msg.d?.type, channel: msg.d?.channel_type, extra: msg.d?.extra?.type }))
        if (msg.d?.type === 255 && msg.d.extra?.type === 'message_btn_click') {
          Promise.resolve(onClick(msg.d)).catch((error) => log.error('处理 KOOK 按钮点击失败', error.message))
        } else if (msg.d?.type === 255 && msg.d.extra?.type === 'joined_guild' && onJoin) {
          Promise.resolve(onJoin(msg.d)).catch((error) => log.error('处理 KOOK 新人进服事件失败', error.message))
        } else if (onWorkbench && msg.d?.channel_type === 'PERSON' && [1, 9].includes(msg.d.type)
          && typeof msg.d.content === 'string' && msg.d.content.trim() === '工作台') {
          const author = msg.d.extra?.author
          const userId = String(msg.d.author_id ?? '')
          if (userId === '1' || author?.bot || (author?.id != null && String(author.id) !== userId)) return
          Promise.resolve(onWorkbench(userId, String(msg.d.msg_id ?? ''))).catch(() => log.warn('处理 KOOK 工作台请求失败'))
        }
        return
      case 3: // PONG
        clearTimeout(pongTimer)
        return
      case 5: // 要求重新连接：清空序号，重新获取地址
        sn = 0
        socket.close()
        return
      default:
    }
  }

  connect()
  return {
    close() {
      stopped = true
      clear()
      clearTimeout(waitTimer)
      const socket = ws
      ws = null
      socket?.close()
    },
  }
}
