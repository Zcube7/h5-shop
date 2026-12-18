import { createSSRApp } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { expect, it } from 'vitest'
import BoosterAvatar from '../src/components/BoosterAvatar.vue'
import { hallRoutes } from '../src/mock/hall.js'
import { partnerRoutes } from '../src/mock/partners.js'
import { buildCatalog, DEFAULT_SETTINGS } from '../src/mock/seed.js'
import { shopRoutes } from '../src/mock/shop.js'
import { staffRoutes } from '../src/mock/staff.js'
import { teamSummary } from '../src/mock/stats.js'
import { buyerFamily, familyList } from '../src/mock/vipFamily.js'
import { workRoutes } from '../src/mock/work.js'

const local = '/api/files/a35f6141-5b86-4cd7-a4fe-4c155b35c83f'
const remote = 'https://img.kookapp.cn/avatars/example.jpg'

function fixture() {
  const member = (role, id, name, kookId) => ({
    role, id, name, kookId, username: 'login_' + id, status: 'active', passwordHash: 'test',
    games: ['df-top'], online: role === 'booster', maxActive: 3,
  })
  const admin = member('admin', 's11', '店主', '901')
  const cs = member('cs', 's12', '客服甲', '902')
  const booster = { ...member('booster', 's13', '店内昵称', '903'), profile: { avatar: local, rank: 'PRO', gender: '', bio: '' } }
  const peer = member('booster', 's14', '打手乙', '')
  const data = { ...buildCatalog(), users: [], orders: [], staff: [admin, cs, booster, peer], partners: [], cards: [] }
  const profiles = new Map([
    ['901', { avatar: remote, nickname: '管理员昵称' }],
    ['902', { avatar: remote, nickname: '客服昵称' }],
    ['903', { avatar: remote, nickname: '新名字', username: 'KookUser', identifyNum: '0012',
      aliases: ['原来的名字'], roles: ['测试等级'], online: false, inGuild: true, activeAt: 123, syncedAt: 456 }],
  ])
  const ctx = {
    real: true, now: Date.now, settings: () => DEFAULT_SETTINGS, kookProfiles: () => profiles,
    load: key => structuredClone(data[key]), save: (key, rows) => { data[key] = structuredClone(rows) },
  }
  const api = { ...staffRoutes(ctx), ...workRoutes(ctx), ...shopRoutes(ctx), ...partnerRoutes(ctx), ...hallRoutes(ctx) }
  const list = (me, keyword = '') => api['GET /admin/staff/list']({ keyword }, { me })
  return { ctx, data, admin, cs, booster, peer, profiles, api, list }
}

it('管理员按店铺和 KOOK 身份检索，客服只能按店内昵称查在职打手', () => {
  const { admin, cs, booster, profiles, api, list } = fixture()
  for (const keyword of ['s13', '店内昵称', '903', '新名字', '原来的名字', 'kookuser#0012']) {
    expect(list(admin, keyword)).toMatchObject([{
      id: booster.id, name: booster.name, rank: 'PRO', online: true, avatar: local, kookAvatar: remote,
      kookProfile: profiles.get('903'),
    }])
    if (keyword !== '店内昵称') expect(list(cs, keyword)).toEqual([])
  }
  for (const me of [admin, cs, booster]) {
    expect(api['GET /admin/me']({}, { me })).toMatchObject({ name: me.name, role: me.role, kookAvatar: remote })
    expect(list(admin, me.kookId)).toMatchObject([{ id: me.id, kookAvatar: remote }])
  }
  expect(list(cs, booster.name)[0]).toMatchObject({ avatar: local, kookAvatar: remote, online: true })
  for (const key of ['kookId', 'kookProfile', 'internalNote', 'username']) expect(list(cs, booster.name)[0]).not.toHaveProperty(key)
})

it('派单、工作台、固排、商城选人和会员小窝只传展示头像，不暴露 KOOK 身份或改接单状态', () => {
  const { ctx, data, cs, booster, peer, profiles, api } = fixture()
  const buyer = { id: '20003', status: 'active', vipFloor: 3, familyIds: [booster.id], familyLockedAt: 123 }
  data.users = [buyer]
  const find = rows => rows.find(r => r.id === booster.id)
  const views = [
    find(api['GET /boosters']({}, {})),
    find(api['GET /goods/detail']({ id: 'top-02' }, {}).boosters),
    find(api['GET /admin/workbench/cs']({}, { me: cs }).boosters),
    api['GET /admin/booster/workbench']({}, { me: booster }).me,
    api['GET /admin/booster/hall']({}, { me: booster }).me,
    find(api['GET /admin/booster/partner']({}, { me: peer }).candidates),
    buyerFamily(ctx, buyer).members[0], familyList(ctx, {}).list[0].members[0],
    find(teamSummary([], data.staff, Date.now(), profiles).rank),
  ]
  for (const view of views) {
    expect(view).toMatchObject({ id: booster.id, name: booster.name, avatar: local, kookAvatar: remote })
    for (const field of ['kookProfile', 'kookId', 'username', 'roles', 'aliases', 'activeAt', 'inGuild', 'syncedAt']) {
      expect(view).not.toHaveProperty(field)
    }
  }
  expect(views[0].status).toBe('available')
  expect(views[3].online).toBe(true)
})

it('编辑资料、移除本地头像、换绑和解绑都不会把同步数据写回员工档案', () => {
  const { data, admin, booster, profiles, api, list } = fixture()
  const save = d => api['POST /admin/me/profile'](d, { me: booster })
  expect(save({ bio: '个人介绍' })).toMatchObject({ avatar: local, kookAvatar: remote })
  expect(save({ avatar: '' })).toMatchObject({ avatar: '', kookAvatar: remote })
  expect(() => save({ avatar: remote })).toThrow()
  expect(() => save({ kookAvatar: remote })).toThrow()
  expect(data.staff.find(s => s.id === booster.id)).toEqual({ ...booster, profile: { ...booster.profile, bio: '个人介绍', avatar: '' } })
  const bind = kookId => api['POST /admin/staff/kook']({ id: booster.id, kookId }, { me: admin })
  profiles.set('904', { nickname: '新账号', avatar: 'https://example.com/image.jpg' })
  bind('904')
  expect(list(admin, '原来的名字')).toEqual([])
  expect(list(admin, '904')[0]).not.toHaveProperty('kookAvatar')
  bind('')
  expect(list(admin, booster.name)[0]).not.toHaveProperty('kookProfile')
  expect(JSON.stringify(data.staff)).not.toContain('https://')
})

it('打手头像优先本地上传，其次 KOOK，缺失或不可信时显示原有插画', async () => {
  const render = (avatar, kookAvatar) => renderToString(createSSRApp(BoosterAvatar, { avatar, kookAvatar, name: '打手' }))
  const uploaded = await render(local, remote)
  expect(uploaded).toContain(local)
  expect(uploaded).not.toContain(remote)
  expect(await render('', remote)).toContain(remote)
  expect(await render('', 'https://example.com/avatar.jpg')).toContain('<svg')
})
