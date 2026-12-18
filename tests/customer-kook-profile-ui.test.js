import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { describe, expect, it, vi } from 'vitest'
import KookProfile from '../src/admin/components/KookProfile.vue'
import UserCell from '../src/admin/components/UserCell.vue'

vi.mock('../src/config.js', async original => ({ ...(await original()), REAL_BACKEND: true }))

const profile = {
  nickname: '最新昵称', username: 'test-user', identifyNum: '0012',
  inGuild: true, online: true, activeAt: Date.UTC(2026, 11, 17, 16, 10),
  roles: ['VIP3', '顾客'], aliases: ['原昵称', '旧名<script>'],
  avatar: 'https://img.kookapp.cn/assets/test.png', syncedAt: Date.UTC(2026, 11, 17, 17),
}
const renderProfile = (overrides = {}, compact = false) => renderToString(createSSRApp(KookProfile, {
  profile: { ...profile, ...overrides }, kookId: '8001', compact,
}))

describe('后台顾客头像与只读 KOOK 资料', () => {
  it('订单、派单和顾客列表的共用单元格优先自传头像，姓名和编号仍为本地记录', async () => {
    const local = '/api/files/ae1bded1-dcdc-411a-998f-a744d271b763'
    const render = avatar => renderToString(createSSRApp(UserCell, {
      user: { nickname: '本地昵称', id: '10001', avatar, kookAvatar: profile.avatar, kookProfile: profile },
      size: 30,
    }))
    const html = await render(local)
    expect(html).toContain(local)
    expect(html).not.toContain(profile.avatar)
    const synced = await render('')
    expect(synced).toContain(profile.avatar)
    expect(synced).toContain('本地昵称')
    expect(synced).toContain('ID 10001')
    expect(synced).not.toMatch(/原昵称|最新昵称|test-user|VIP3/)
  })

  it('详情区分最近活跃和同步时间，按北京时间显示，曾用名按纯文本渲染', async () => {
    const html = await renderProfile()
    for (const text of [
      '最新昵称', 'test-user#0012', 'KOOK ID 8001', '在线', '在服', '最近活跃',
      '2026-12-18 00:10', '同步于 2026-12-18 01:00', '身份组', 'VIP3', '曾用名', '原昵称、旧名&lt;script&gt;',
    ]) expect(html).toContain(text)
    expect(html).not.toMatch(/<script>|<input|<img/)
  })

  it('列表摘要保留账号和 ID，完整的身份组、曾用名在提示中展示', async () => {
    const html = await renderProfile({ online: false }, true)
    expect(html).toContain('title=')
    expect(html).toContain('曾用名 原昵称')
    expect(html).toContain('身份组 VIP3、顾客')
    const visible = html.replace(/<[^>]*>/g, '')
    expect(visible).toContain('离线')
    expect(visible).toContain('test-user#0012')
    expect(visible).toContain('ID 8001')
    expect(visible).not.toMatch(/原昵称|VIP3/)
  })

  it('未知状态不当作离线，已离开服务器时不沿用旧在线状态', async () => {
    const unknown = await renderProfile({ inGuild: null, online: null, roles: [], aliases: [], activeAt: null })
    expect(unknown).toContain('状态未知')
    expect(unknown).toContain('暂无记录')
    expect(unknown).not.toContain('离线')
    const departed = await renderProfile({ inGuild: false, online: true })
    expect(departed).toContain('不在服')
    expect(departed).not.toContain('在线')
  })
})
