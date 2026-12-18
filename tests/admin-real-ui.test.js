import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createSSRApp } from 'vue'
import { ID_INJECTION_KEY } from 'element-plus'
import { renderToString } from 'vue/server-renderer'
import { authApi, boosterApi, kookApi, ordersApi, workApi } from '../src/admin/api'
import { get, post } from '../src/admin/api/request'
import { useAuthStore } from '../src/admin/stores/auth'
import { loginAs, loginFromQuery } from '../src/admin/utils/demo'
import { dateTime, dayStart } from '../src/admin/utils/fmt'
import { boosterFields, businessFields, dispatchableStaff } from '../src/admin/utils/serviceFields'
import Login from '../src/admin/views/Login.vue'
import Password from '../src/admin/views/Password.vue'

vi.mock('../src/config.js', async (original) => ({ ...(await original()), REAL_BACKEND: true, USE_MOCK: false }))
vi.mock('../src/admin/api/request.js', () => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('vue-router', async (original) => {
  const actual = await original()
  return {
    ...actual, createWebHashHistory: actual.createMemoryHistory,
    useRouter: () => ({}), useRoute: () => ({ query: { redirect: '/b/hall/demo' } }),
  }
})
vi.mock('element-plus/es/components/base/style/css', () => ({}))
vi.mock('element-plus/es/components/form/style/css', () => ({}))
vi.mock('element-plus/es/components/form-item/style/css', () => ({}))
vi.mock('element-plus/es/components/button/style/css', () => ({}))
vi.mock('element-plus/es/components/input/style/css', () => ({}))
vi.mock('element-plus/es/components/icon/style/css', () => ({}))
vi.mock('element-plus/es/components/tag/style/css', () => ({}))

const me = { id: 'a1', role: 'admin', username: 'user_1', name: '店长' }
let pinia
const renderPage = page => renderToString(createSSRApp(page).use(pinia)
  .component('RouterLink', { render: () => null })
  .provide(ID_INJECTION_KEY, { prefix: 1, current: 0 }))
beforeEach(() => {
  pinia = createPinia()
  setActivePinia(pinia)
  vi.clearAllMocks()
})

describe('后台真实账号', () => {
  it('管理员发布频道工作台时默认更新原卡，只有明确补发才替换，均不指定个人', () => {
    kookApi.publishWorkbench('9002')
    kookApi.publishWorkbench('9002', true)
    expect(post.mock.calls).toEqual([
      ['/kook/workbench', { channelId: '9002', replace: false }],
      ['/kook/workbench', { channelId: '9002', replace: true }],
    ])
  })

  it('初始化时只发送必要的字段，身份恢复不依赖本地令牌', () => {
    authApi.setupStatus()
    expect(get).toHaveBeenCalledWith('/setup')
    const form = { username: 'user_1', name: '店长', password: 'example1', confirmPassword: 'example1' }
    authApi.setup({ ...form, role: 'cs' })
    expect(post).toHaveBeenCalledWith('/setup', form)
    const auth = useAuthStore()
    auth.set({ ...me, token: 'ignored', mustChangePassword: true })
    expect(auth.loggedIn).toBe(true)
    expect(auth.token).toBe('')
    expect(auth.mustChangePassword).toBe(true)
    authApi.changePassword('example1', 'example2')
    expect(post).toHaveBeenCalledWith('/me/password', { oldPassword: 'example1', newPassword: 'example2' })
    auth.set(me)
    expect(auth.loggedIn).toBe(true)
    expect(auth.mustChangePassword).toBe(false)
    auth.clear()
    expect(auth.loggedIn).toBe(false)
  })

  it('真实登录页不预填或切换演示账号', async () => {
    const html = await renderPage(Login)
    expect(html).toContain('正在检查店铺初始化状态')
    expect(html).not.toMatch(/演示账号|admin123/)
    await loginFromQuery()
    await expect(loginAs('admin')).rejects.toThrow('请使用本人账号登录')
    expect(post).not.toHaveBeenCalled()
  })

  it('首次改密页没有取消入口，用户后续主动改密可以取消', async () => {
    const auth = useAuthStore()
    auth.set({ ...me, mustChangePassword: true })
    const forced = await renderPage(Password)
    expect(forced).toContain('首次登录，请修改密码')
    expect(forced).toContain('第一栏请填刚才登录员工账号时用的临时密码')
    expect(forced).toContain('邀请码只用于进入内测页面')
    expect(forced).toContain('退出登录')
    expect(forced).not.toContain('取消')
    auth.set(me)
    const voluntary = await renderPage(Password)
    expect(voluntary).toContain('取消')
    expect(voluntary).not.toContain('退出登录')
  })

  it('刷新、直接输链接或跳往登录页都不能越过首次改密，完成后可回到原单', async () => {
    const { default: router } = await import('../src/admin/router/index.js')
    // 只验证真实路由表和导航守卫，不挂载图表或后台布局。
    for (const route of router.getRoutes()) {
      if (route.components) route.components.default = { render: () => null }
    }
    vi.stubGlobal('document', { title: '' })
    try {
      const auth = useAuthStore()
      const link = '/b/hall/o123'
      await router.push(link)
      expect(router.currentRoute.value).toMatchObject({ name: 'login', query: { redirect: link } })
      auth.set({ ...me, role: 'booster', mustChangePassword: true })
      await router.push(link)
      expect(router.currentRoute.value).toMatchObject({ name: 'password', query: { redirect: link } })
      await router.push('/login')
      expect(router.currentRoute.value.name).toBe('password')
      await router.push('/b/work')
      expect(router.currentRoute.value.name).toBe('password')
      auth.set({ ...me, role: 'booster' })
      await router.push(link)
      expect(router.currentRoute.value.fullPath).toBe(link)
      expect(router.hasRoute('goods-cards')).toBe(false)
    } finally {
      vi.unstubAllGlobals()
    }
  })
})

describe('后台真实服务单', () => {
  it('商品额外资料不重复采集联系方式、游戏 ID、组队码或游戏密码', () => {
    const fields = ['区服', 'QQ / 微信', '游戏 ID', '游戏密码', '游戏账号', '组队码', '段位'].map((label) => ({ label }))
    expect(businessFields(fields).map((f) => f.label)).toEqual(['区服', '段位'])
  })

  it('打手仅在服务中看见游戏 ID 和组队码，任何状态均不展示联系方式', () => {
    const order = { contact: 'private', gameId: 'game-123', teamCode: 'team-123',
      form: [{ label: '区服', visible: 'booster', value: '一区' }, { label: 'QQ', visible: 'booster', value: 'private' }] }
    const shown = (status, paused) => boosterFields({ ...order, status, paused }).map((f) => f.value)
    expect(shown('serving')).toEqual(['一区', 'game-123', 'team-123'])
    expect(shown('serving', true)).toEqual(['一区'])
    for (const status of ['dispatching', 'assigned', 'awaitingStart', 'confirming', 'completed', 'refunding']) {
      expect(shown(status)).toEqual(['一区'])
    }
    expect(dispatchableStaff([{ id: 'a', hasLogin: true }, { id: 'b', hasLogin: false }])).toEqual([{ id: 'a', hasLogin: true }])
  })

  it('派单沿用原核对信息并附订单版本，改码、报单和审核传入各自操作时的版本', () => {
    const expectedAssignment = { status: 'assigned', ids: ['b1'], stateAt: 10 }
    workApi.dispatch('o', ['b2'], '', expectedAssignment, 3)
    expect(post).toHaveBeenCalledWith('/orders/dispatch', { orderId: 'o', boosterIds: ['b2'], note: '', expectedAssignment, version: 3 })
    ordersApi.teamCode('o', 't1', 4)
    expect(post).toHaveBeenCalledWith('/orders/team-code', { orderId: 'o', teamCode: 't1', version: 4 })
    boosterApi.report('o', '已完成', [], 5)
    expect(post).toHaveBeenCalledWith('/booster/report', { orderId: 'o', text: '已完成', images: [], version: 5 })
    workApi.rejectReport('o', '请补充截图', 6)
    expect(post).toHaveBeenCalledWith('/orders/reject-report', { orderId: 'o', reason: '请补充截图', version: 6 })
    workApi.confirm('o', 8)
    expect(post).toHaveBeenCalledWith('/orders/confirm', { orderId: 'o', version: 8 })
  })

  it('按北京时间显示并查询日期，不依赖浏览器时区', () => {
    const midnight = Date.UTC(2026, 11, 14, 16)
    expect(dateTime(midnight - 1)).toBe('2026-12-14 23:59')
    expect(dateTime(midnight)).toBe('2026-12-15 00:00')
    expect(dayStart(String(new Date(2026, 11, 15).getTime()))).toBe(midnight)
  })
})
