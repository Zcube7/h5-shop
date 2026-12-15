// 演示版：一键切换角色（用演示账号登录后整页刷新，上一个角色的页面状态清干净）
import { demoAccount } from '@/constants/staff'
import { REAL_BACKEND } from '@/config'
import { authApi } from '../api'
import { homeOf } from '../roles'
import { useAuthStore } from '../stores/auth'

/** 用演示账号登录，返回这个角色的首页 */
export async function loginAs(username) {
  if (REAL_BACKEND) throw new Error('请使用本人账号登录')
  const a = demoAccount(username)
  if (!a) throw new Error('没有这个演示账号')
  const r = await authApi.login(a.username, a.password)
  useAuthStore().set(r)
  return homeOf(r.role)
}

/** 切换到另一个演示账号并整页刷新 */
export async function switchTo(username) {
  if (REAL_BACKEND) return
  const auth = useAuthStore()
  if (auth.token) await authApi.logout().catch(() => {})
  const home = await loginAs(username)
  window.location.hash = `#${home}`
  window.location.reload()
}

/** 打开 admin.html?as=kefu1 时直接以这个账号登录（方便把某个角色的页面发给别人看） */
export async function loginFromQuery() {
  if (REAL_BACKEND) return
  const url = new URL(window.location.href)
  const as = url.searchParams.get('as')
  if (!as || !demoAccount(as)) return
  url.searchParams.delete('as')
  try {
    const home = await loginAs(as)
    const hall = useAuthStore().role === 'booster' && /^#\/b\/hall(?:[/?]|$)/.test(url.hash)
    if (!hall) url.hash = `#${home}`
  } catch {
    /* 登录失败就照常进登录页 */
  }
  window.history.replaceState(null, '', url.toString())
}

/** 等待时长的颜色：待派单 / 待接单 / 待确认 超过 30 分钟标黄，超过 2 小时标红 */
const WATCHED = ['dispatching', 'assigned', 'awaitingStart', 'confirming']
export function waitLevel(status, ms) {
  if (!WATCHED.includes(status)) return ''
  if (ms >= 2 * 3600_000) return 'danger'
  if (ms >= 30 * 60_000) return 'warn'
  return ''
}

/** 时长：12 分钟 / 2 小时 5 分 / 3 天 */
export function duration(ms) {
  const m = Math.max(0, Math.floor(ms / 60_000))
  if (m < 1) return '刚刚'
  if (m < 60) return `${m} 分钟`
  if (m < 24 * 60) return `${Math.floor(m / 60)} 小时${m % 60 ? ` ${m % 60} 分` : ''}`
  return `${Math.floor(m / 1440)} 天`
}

/** 演示用的报单截图：画一张带文字的 JPEG（浏览器里没有现成截图时用） */
export function demoScreenshot(title = '结算截图') {
  const canvas = document.createElement('canvas')
  canvas.width = 640
  canvas.height = 360
  const c = canvas.getContext('2d')
  const hue = Math.floor(Math.random() * 360)
  const g = c.createLinearGradient(0, 0, 640, 360)
  g.addColorStop(0, `hsl(${hue} 60% 45%)`)
  g.addColorStop(1, `hsl(${(hue + 40) % 360} 60% 30%)`)
  c.fillStyle = g
  c.fillRect(0, 0, 640, 360)
  c.fillStyle = 'rgba(255,255,255,0.92)'
  c.font = 'bold 40px sans-serif'
  c.textAlign = 'center'
  c.fillText(title, 320, 170)
  c.font = '22px sans-serif'
  c.fillText(`演示截图 · ${new Date().toLocaleString('zh-CN', { hour12: false })}`, 320, 220)
  return canvas.toDataURL('image/jpeg', 0.8)
}
