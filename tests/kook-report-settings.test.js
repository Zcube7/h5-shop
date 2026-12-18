import { expect, it, vi } from 'vitest'
import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { ID_INJECTION_KEY } from 'element-plus'
import KookReportSettings from '../src/admin/components/KookReportSettings.vue'

vi.mock('../src/admin/api/index.js', () => ({ settingsApi: { save: vi.fn() } }))
vi.mock('element-plus/es/components/base/style/css', () => ({}))
vi.mock('element-plus/es/components/form/style/css', () => ({}))
vi.mock('element-plus/es/components/form-item/style/css', () => ({}))
vi.mock('element-plus/es/components/button/style/css', () => ({}))
vi.mock('element-plus/es/components/switch/style/css', () => ({}))

it('设置分开显示打手与管理员接收人数、五个开关和各批次状态，不显示卡片明细', async () => {
  const page = createSSRApp(KookReportSettings, {
    initial: { reportAdminDailyEnabled: true, reportQueryEnabled: true },
    reports: { eligible: 121, adminEligible: 2, latest: ['daily','weekly','adminDaily','adminWeekly'].map(kind => ({
      kind, label: '2026-12-20', sent: 9, failed: 1, pending: 2, skipped: 3, content: 'hidden-test',
    })) },
  }).provide(ID_INJECTION_KEY, { prefix: 1, current: 0 })
  const html = await renderToString(page)
  expect(html.match(/role="switch"/g)).toHaveLength(5)
  expect(html.match(/aria-checked="true"/g)).toHaveLength(2)
  expect(html).not.toContain('hidden-test')
  for (const text of ['121 名打手符合条件','2 名管理员符合条件','经营日报','经营周报','打手日报','打手周报','上周战报','已发 9','失败 1','跳过 3','待发 2']) expect(html).toContain(text)
})
