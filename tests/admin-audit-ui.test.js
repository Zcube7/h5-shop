import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createPinia, setActivePinia } from 'pinia'
import { createSSRApp } from 'vue'
import { ID_INJECTION_KEY, ZINDEX_INJECTION_KEY } from 'element-plus'
import { renderToString } from 'vue/server-renderer'
import { auditApi } from '../src/admin/api'
import { get, post } from '../src/admin/api/request'
import { canVisit, menuOf } from '../src/admin/roles'
import { useAuthStore } from '../src/admin/stores/auth'
import { auditCriteria, countdown, knownLimit } from '../src/admin/utils/audit'
import AuditRecords from '../src/admin/components/AuditRecords.vue'
import Audit from '../src/admin/views/Audit.vue'

vi.mock('../src/config.js', () => ({ REAL_BACKEND: true, USE_MOCK: false }))
vi.mock('../src/admin/api/request.js', () => ({ get: vi.fn(), post: vi.fn() }))
vi.mock('element-plus/es/components/base/style/css', () => ({}))
vi.mock('element-plus/es/components/button/style/css', () => ({}))
vi.mock('element-plus/es/components/input/style/css', () => ({}))
vi.mock('element-plus/es/components/select/style/css', () => ({}))
vi.mock('element-plus/es/components/option/style/css', () => ({}))
vi.mock('element-plus/es/components/pagination/style/css', () => ({}))
vi.mock('vue-router', async (original) => {
  const router = await original()
  return { ...router, createWebHashHistory: router.createMemoryHistory }
})

beforeEach(() => {
  setActivePinia(createPinia())
  vi.clearAllMocks()
})
afterEach(() => vi.unstubAllGlobals())

describe('登录与操作日志', () => {
  it('组件只对已完成改密的管理员渲染日志面板', async () => {
    const pinia = createPinia()
    const auth = useAuthStore(pinia)
    const render = () => renderToString(createSSRApp(Audit).use(pinia)
      .provide(ZINDEX_INJECTION_KEY, { current: 0 })
      .provide(ID_INJECTION_KEY, { prefix: 2, current: 0 }))
    for (const role of ['buyer', 'cs', 'booster', 'admin']) {
      auth.set({ id: role, role, mustChangePassword: role === 'admin' })
      expect(await render()).not.toContain('当前登录限制')
    }
    auth.set({ id: 'a', role: 'admin' })
    const html = await render()
    expect(html).toContain('当前登录限制')
    expect(html).toContain('登录与操作记录')
  })

  it('真实版菜单与直接访问均限已完成改密的管理员', async () => {
    const { default: router } = await import('../src/admin/router/index.js')
    for (const route of router.getRoutes()) {
      if (route.components) route.components.default = { render: () => null }
    }
    vi.stubGlobal('document', { title: '' })
    const auth = useAuthStore()
    await router.push('/audit')
    expect(router.currentRoute.value.name).toBe('login')
    for (const role of ['buyer', 'cs', 'booster']) {
      auth.set({ role, id: role })
      expect(menuOf(role).some(m => m.path === '/audit')).toBe(false)
      expect(canVisit('/audit', role)).toBe(false)
      await router.push('/audit')
      expect(router.currentRoute.value.path).toBe({ buyer: '/login', cs: '/work', booster: '/b/work' }[role])
    }
    auth.set({ role: 'admin', id: 'a', mustChangePassword: true })
    await router.push('/audit')
    expect(router.currentRoute.value.name).toBe('password')
    auth.set({ role: 'admin', id: 'a' })
    expect(menuOf('admin').find(m => m.path === '/audit')?.title).toBe('登录与操作日志')
    await router.push('/audit')
    expect(router.currentRoute.value.name).toBe('audit')
  })

  it('按北京时间筛选，结束日包含全天，分页与结果条件传给审计接口', () => {
    const input = { keyword: '  player  ', category: 'auth', result: 'limited', from: '2026-12-31', to: '2027-01-01' }
    auditApi.list({ ...auditCriteria(input), page: 2, size: 20 })
    expect(get).toHaveBeenCalledWith('/audit', {
      keyword: 'player', category: 'auth', result: 'limited', page: 2, size: 20,
      from: Date.UTC(2026, 11, 30, 16), to: Date.UTC(2027, 0, 1, 16),
    }, { silent: true })
    expect(auditCriteria({ ...input, from: '', to: '' })).toMatchObject({ from: '', to: '' })
  })

  it('只允许已知账号解限，提交单个入口的账号和原版本，倒计时向上取整', () => {
    const row = { realm: 'staff', username: 'support', role: 'cs', version: 19, failures: 6 }
    expect(knownLimit(row)).toBe(true)
    expect(knownLimit({ ...row, realm: 'recover', role: 'buyer' })).toBe(true)
    expect(knownLimit({ ...row, role: 'guest' })).toBe(false)
    expect(knownLimit({ ...row, realm: 'global' })).toBe(false)
    expect(knownLimit({ ...row, username: '' })).toBe(false)
    expect(knownLimit({ ...row, version: null })).toBe(false)
    auditApi.unlock(row)
    expect(post).toHaveBeenCalledWith('/audit/unlock', { username: 'support', realm: 'staff', version: 19 })
    expect(countdown(60_001)).toBe('1 分 1 秒')
    expect(countdown(-500)).toBe('0 秒')
  })

  it('日志区分成功、失败和受限，旧记录没有原因时提供明确提示', async () => {
    const base = { at: Date.UTC(2026, 11, 14, 16), role: 'admin', actor: '店长', username: 'owner', target: '测试对象' }
    const rows = [
      { ...base, id: 1, label: '员工登录', outcome: 200 },
      { ...base, id: 2, label: '历史操作', outcome: 400 },
      { ...base, id: 3, label: '员工修改密码', outcome: 429, reason: '稍后重试' },
    ]
    const html = await renderToString(createSSRApp(AuditRecords, { rows }))
    for (const label of ['2026-12-15 00:00:00', '店长', 'owner', '测试对象', '员工登录', '成功', '失败', '受限', '未记录原因', '稍后重试']) {
      expect(html).toContain(label)
    }
  })

  it('演示环境不注册日志路由，也不展示菜单', async () => {
    vi.resetModules()
    vi.doMock('../src/config.js', () => ({ REAL_BACKEND: false, USE_MOCK: true }))
    try {
      const { default: router } = await import('../src/admin/router/index.js')
      const demo = await import('../src/admin/roles.js')
      expect(router.hasRoute('audit')).toBe(false)
      expect(demo.canVisit('/audit', 'admin')).toBe(false)
      expect(demo.menuOf('admin').some(m => m.path === '/audit')).toBe(false)
    } finally {
      vi.doUnmock('../src/config.js')
      vi.resetModules()
    }
  })
})
