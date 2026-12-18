import { randomUUID } from 'node:crypto'
import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createSSRApp, h } from 'vue'
import { renderToString } from 'vue/server-renderer'
import { afterEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../server/database.mjs'
import { matchRolesForVipLevels, matchVipLevel, normalizeKookRoles } from '../server/kook-vip-tags.mjs'
import { prepareTrial } from '../server/trial-data.mjs'
import KookTagPreview from '../src/admin/components/KookTagPreview.vue'
import {
  DEFAULT_KOOK_ROLE_COLOR,
  DEFAULT_VIP_TAGS,
  extractKookRoleColors,
  inferRosterVipTagNames,
  kookIntToHex,
  normalizeHexColor,
  normalizeVipTags,
} from '../src/constants/vip.js'
import { withSettingsBase } from '../src/utils/settingsPatch.js'
import { expectErr, setup } from './helpers.js'
import { localShop } from './local-helpers.js'

const GUILD_MAIN = '3076809726117191'
const GUILD_FALLBACK = '9000000000000002'

const credentials = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}

function fakeKook() {
  const json = (body, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } })

  async function fetch(url) {
    const parsed = new URL(url)
    const path = parsed.pathname.replace('/api/v3', '')
    if (path === '/gateway/index') return json({ code: 0, data: { url: 'wss://gateway.test/ws' } })
    if (path === '/guild/list') {
      return json({
        code: 0,
        data: {
          items: [
            { id: GUILD_MAIN, name: '玩神电竞' },
            { id: GUILD_FALLBACK, name: '备用测试服' },
          ],
        },
      })
    }
    if (path === '/guild/view') {
      const gid = parsed.searchParams.get('guild_id')
      if (gid === GUILD_FALLBACK) {
        return json({ code: 0, data: { id: GUILD_FALLBACK, name: '备用测试服', roles: [] } })
      }
      return json({
        code: 0,
        data: {
          id: GUILD_MAIN,
          name: '玩神电竞',
          roles: [
            { role_id: 0, name: '@全体成员', color: 0, position: 99 },
            { role_id: 101, name: '𝒗1 ⋆ 玩乐', color: 0x409eff, position: 10 },
            { role_id: 102, name: '𝒗2 ⋆ 玩小酱', color: 0xe6a23c, position: 9 },
            { role_id: 103, name: '𝒗3 ⋆ 玩小帅', color: 0xa855f7, position: 8 },
            { role_id: 104, name: '𝒗4 ⋆ 玩大仙', color: 0, position: 7 },
            { role_id: 105, name: '𝒗5 ⋆ 玩仙尊', color: 0xec4899, position: 6 },
            { role_id: 106, name: '𝒗6 ⋆ 玩神', color: 0xf59e0b, gradient_color: [0xf59e0b, 0xef4444], position: 5 },
            { role_id: 201, name: '玩神 ⋆ 板板', color: 0x94a3b8, position: 20 },
            { role_id: 301, name: '玩神 ⋆ 魔王', color: 0xe11d48, position: 4 },
          ],
        },
      })
    }
    if (path === '/guild-role/list') {
      return json({
        code: 0,
        data: {
          items: [
            { role_id: 0, name: '@全体成员', color: 0 },
            { role_id: 501, name: 'VIP1 测试组', color: 0x22c55e },
          ],
        },
      })
    }
    return json({ code: 0, data: {} })
  }

  class WebSocket {
    close() {}
  }

  return { fetch, WebSocket }
}

describe('VIP KOOK 词条工具函数', () => {
  it('规范化十六进制颜色并解析 KOOK 整数色值与助力渐变色', () => {
    expect(normalizeHexColor('')).toBe('')
    expect(normalizeHexColor(null)).toBe('')
    expect(normalizeHexColor('#ABC')).toBe('#aabbcc')
    expect(normalizeHexColor(' #409EFF ')).toBe('#409eff')
    expect(normalizeHexColor('red')).toBeNull()
    expect(normalizeHexColor('#12345')).toBeNull()

    expect(kookIntToHex(0)).toBe('')
    expect(kookIntToHex(-1)).toBe('')
    expect(kookIntToHex(0x00ff00)).toBe('#00ff00')
    expect(kookIntToHex(255)).toBe('#0000ff')

    expect(extractKookRoleColors({ color: 0 })).toEqual({ color: '', colorEnd: '' })
    expect(extractKookRoleColors({ color: 0x409eff })).toEqual({ color: '#409eff', colorEnd: '' })
    expect(extractKookRoleColors({ color: 0xf59e0b, gradient_color: [0xf59e0b, 0xef4444] })).toEqual({
      color: '#f59e0b',
      colorEnd: '#ef4444',
    })
    expect(extractKookRoleColors({ gradient_color: ['#abc', '#abc'] })).toEqual({
      color: '#aabbcc',
      colorEnd: '',
    })
  })

  it('从顾客名册识别常用标签并识别 KOOK 角色对应的 VIP 等级', () => {
    const inferred = inferRosterVipTagNames([
      { vipFloor: 0, kookTag: '玩神 ⋆ 板板' },
      { vipFloor: 3, kookTag: '𝒗3 ⋆ 旧称呼' },
      { vipFloor: 3, kookTag: '𝒗3 ⋆ 玩小帅' },
      { vipFloor: 3, kookTag: '𝒗3 ⋆ 玩小帅' },
      { vipFloor: 5, kookTag: '𝒗5 ⋆ 玩仙尊' },
    ])
    expect(inferred.get(0)).toBeUndefined()
    expect(inferred.get(3)).toBe('𝒗3 ⋆ 玩小帅')
    expect(inferred.get(5)).toBe('𝒗5 ⋆ 玩仙尊')

    const tags = normalizeVipTags(undefined, [{ vipFloor: 5, kookTag: '𝒗5 ⋆ 玩仙尊' }])
    expect(tags).toHaveLength(6)
    expect(tags[0].name).toBe(DEFAULT_VIP_TAGS[0].name)
    expect(tags[4].name).toBe('𝒗5 ⋆ 玩仙尊')

    expect(matchVipLevel('𝒗1 ⋆ 玩乐')).toBe(1)
    expect(matchVipLevel('𝒗6 ⋆ 玩神')).toBe(6)
    expect(matchVipLevel('VIP3 贵宾')).toBe(3)
    expect(matchVipLevel('玩神 ⋆ 板板')).toBe(0)
    expect(matchVipLevel('玩神 ⋆ 明星')).toBe(0)

    const roles = normalizeKookRoles([
      { role_id: 0, name: '@全体成员', color: 0 },
      { role_id: 11, name: '𝒗2 ⋆ 玩小酱', color: 0xe6a23c },
    ])
    expect(roles).toHaveLength(1)
    expect(matchRolesForVipLevels(roles)[2]).toMatchObject({ id: '11', name: '𝒗2 ⋆ 玩小酱', color: '#e6a23c' })
    expect(matchRolesForVipLevels(roles)[1]).toBeNull()
  })
})

describe('设置接口 vipTags 读写、校验与内测复制', () => {
  it('未保存过 vipTags 时自动参考名册标签，保存后以设置值为准并做严格校验', () => {
    const env = setup({ catalog: 'new' })
    env.admin('POST', '/admin/customers/save', { kookName: '仙尊老板', kookTag: '𝒗5 ⋆ 玩仙尊', vipFloor: 5, note: '' })

    const initial = env.admin('GET', '/admin/settings')
    expect(initial.vipTagsSaved).toBe(false)
    expect(initial.vipTags).toHaveLength(6)
    expect(initial.vipTags[4].name).toBe('𝒗5 ⋆ 玩仙尊')

    const nextTags = initial.vipTags.map((t, i) =>
      i === 2
        ? { roleId: '103', name: '𝒗3 ⋆ 玩小帅PRO', color: '#ABC', colorEnd: '#f43f5e' }
        : i === 3
          ? { roleId: '', name: '𝒗4 ⋆ 默认灰', color: '', colorEnd: '#123456' }
          : t,
    )
    const saved = env.admin('POST', '/admin/settings', withSettingsBase({ vipTags: nextTags }, initial))
    expect(saved.vipTagsSaved).toBe(true)
    expect(saved.vipTags[2]).toEqual({
      roleId: '103',
      name: '𝒗3 ⋆ 玩小帅PRO',
      color: '#aabbcc',
      colorEnd: '#f43f5e',
    })
    // 主色为空时自动清空渐变尾色
    expect(saved.vipTags[3]).toEqual({
      roleId: '',
      name: '𝒗4 ⋆ 默认灰',
      color: '',
      colorEnd: '',
    })

    const cs = env.as('kefu1')
    expectErr(() => cs('POST', '/admin/settings', { vipTags: nextTags }), 403)
    expectErr(() => env.admin('POST', '/admin/settings', { vipTags: nextTags.slice(0, 5) }), 400)
    expectErr(() => env.admin('POST', '/admin/settings', {
      vipTags: nextTags.map((t, i) => (i === 0 ? { ...t, color: 'not-a-color' } : t)),
    }), 400)
    expectErr(() => env.admin('POST', '/admin/settings', {
      vipTags: nextTags.map((t, i) => (i === 0 ? { ...t, roleId: '0' } : t)),
    }), 400)
    expectErr(() => env.admin('POST', '/admin/settings', {
      vipTags: nextTags.map((t, i) => (i === 0 ? { ...t, name: '字'.repeat(41) } : t)),
    }), 400)
  })

  it('VIP 门槛的 Tag 和 KOOK 身份同步读写同一份 VIP 角色对应', () => {
    const env = setup({ catalog: 'new' })
    const initial = env.admin('GET', '/admin/settings')
    const tags = initial.vipTags
    // 在「设置 → VIP 门槛」里关联角色，身份同步那边同时看到
    const saved = env.admin('POST', '/admin/settings', withSettingsBase({
      vipTags: tags.map((t, i) => (i === 2 ? { ...t, roleId: '103' } : t)),
    }, initial))
    expect(saved.kook.vipRoleIds[3]).toBe('103')
    expect(saved.vipTags[2].roleId).toBe('103')
    expect(env.read('settings').vipTags.every((t) => !('roleId' in t))).toBe(true)

    // 在「KOOK 机器人 → 身份同步」里改，VIP 门槛那边同时看到，名称和颜色不受影响
    const synced = env.admin('POST', '/admin/settings', withSettingsBase({ kook: { vipRoleIds: { 3: '303', 5: '505' } } }, saved))
    expect(synced.vipTags[2]).toMatchObject({ roleId: '303', name: saved.vipTags[2].name })
    expect(synced.vipTags[4].roleId).toBe('505')

    // 和身份同步共用同一套校验：不能重复，也不能和员工身份组共用
    expectErr(() => env.admin('POST', '/admin/settings', {
      vipTags: synced.vipTags.map((t, i) => (i === 0 ? { ...t, roleId: '303' } : t)),
    }), 400)
    env.admin('POST', '/admin/settings', withSettingsBase({ kook: { csRoleId: '900' } }, synced))
    expectErr(() => env.admin('POST', '/admin/settings', {
      vipTags: synced.vipTags.map((t, i) => (i === 0 ? { ...t, roleId: '900' } : t)),
    }), 400)
  })

  it('内测首次建库时复制 vipTags 名称与颜色，但剥离生产服 roleId', () => {
    const dir = mkdtempSync(join(realpathSync(tmpdir()), 'h5-vip-trial-'))
    const sourceRoot = join(dir, 'source')
    const trialRoot = join(dir, 'trial')
    const source = openDatabase(sourceRoot)
    try {
      const s = source.load('settings')
      const customTags = DEFAULT_VIP_TAGS.map((t, i) => ({
        ...t,
        roleId: String(100 + i),
        name: i === 5 ? '𝒗6 ⋆ 玩神至尊' : t.name,
      }))
      source.save('settings', { ...s, vipTags: customTags })
      prepareTrial({ sourceRoot, root: trialRoot })
      const trial = openDatabase(trialRoot)
      try {
        const prefs = trial.load('settings')
        expect(prefs.vipTags).toHaveLength(6)
        expect(prefs.vipTags[5]).toMatchObject({ roleId: '', name: '𝒗6 ⋆ 玩神至尊', color: DEFAULT_VIP_TAGS[5].color })
        expect(prefs.vipTags.every((t) => t.roleId === '')).toBe(true)
      } finally {
        trial.close()
      }
    } finally {
      source.close()
      rmSync(dir, { recursive: true, force: true, maxRetries: 3 })
    }
  })
})

describe('真实服务 VIP 设置与 GET /admin/kook/vip-roles', () => {
  let shop
  afterEach(async () => {
    await shop?.close()
    shop = null
  })

  it('设置和机器人两个页面先后提交时，HTTP 409 阻止过期映射和旧客户端整份回写', async () => {
    shop = await localShop()
    const admin = shop.client()
    await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
    const page = await admin.get('/admin/settings')
    const updated = await admin.post('/admin/settings', withSettingsBase({
      kook: { roleGuildId: GUILD_MAIN, vipRoleIds: { 3: '103' } },
    }, page))
    for (const body of [
      withSettingsBase({ notice: '过期保存', kook: { vipRoleIds: { 2: '102' } } }, page),
      { notice: '旧版保存', vipTags: page.vipTags },
    ]) {
      const error = await admin.request('/admin/settings', { method: 'POST', body })
      expect(error).toMatchObject({ status: 409, code: 409 })
    }
    const latest = await admin.get('/admin/settings')
    expect(latest.notice).toBe(updated.notice)
    expect(latest.kook.vipRoleIds).toMatchObject({ 2: '', 3: '103' })
  })

  it('未配置 KOOK 令牌时安静返回 tokenConfigured: false，不抛错', async () => {
    shop = await localShop()
    const admin = shop.client()
    await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
    const res = await admin.get('/admin/kook/vip-roles')
    expect(res).toEqual({
      tokenConfigured: false,
      tokenError: '',
      guilds: [],
      guildId: '',
      guildName: '',
      roles: [],
      matched: {},
    })
  })

  it('配置令牌后读取角色、过滤 @全体成员、识别 VIP1～VIP6 与渐变色，并校验权限和参数', async () => {
    const kook = fakeKook()
    shop = await localShop({
      kook: { env: { SHOP_KOOK_TOKEN: 'valid_test_token_12345' }, fetch: kook.fetch, WebSocket: kook.WebSocket },
    })
    const admin = shop.client()
    await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })

    const csCred = credentials('cs_one')
    await admin.post('/admin/staff/save', { username: csCred.username, name: '客服甲', role: 'cs', password: csCred.password })
    const cs = shop.client()
    await cs.post('/admin/login', { username: csCred.username, password: csCred.password })
    await cs.post('/admin/me/password', { oldPassword: csCred.password, newPassword: randomUUID() })

    expect((await cs.request('/admin/kook/vip-roles')).status).toBe(403)
    expect((await admin.request('/admin/kook/vip-roles?guildId=bad_id')).status).toBe(400)

    const main = await admin.get('/admin/kook/vip-roles')
    expect(main.tokenConfigured).toBe(true)
    expect(main.guildId).toBe(GUILD_MAIN)
    expect(main.guildName).toBe('玩神电竞')
    expect(main.roles.some((r) => r.id === '0')).toBe(false)
    expect(main.matched[1]).toMatchObject({ id: '101', name: '𝒗1 ⋆ 玩乐', color: '#409eff', colorEnd: '' })
    expect(main.matched[4]).toMatchObject({ id: '104', name: '𝒗4 ⋆ 玩大仙', color: '', colorEnd: '' })
    expect(main.matched[5]).toMatchObject({ id: '105', name: '𝒗5 ⋆ 玩仙尊', color: '#ec4899' })
    expect(main.matched[6]).toMatchObject({ id: '106', name: '𝒗6 ⋆ 玩神', color: '#f59e0b', colorEnd: '#ef4444' })

    // /guild/view 的 roles 为空时自动回退到 /guild-role/list
    const fallback = await admin.get('/admin/kook/vip-roles', { guildId: GUILD_FALLBACK })
    expect(fallback.guildId).toBe(GUILD_FALLBACK)
    expect(fallback.matched[1]).toMatchObject({ id: '501', name: 'VIP1 测试组', color: '#22c55e' })
  })
})

describe('KookTagPreview 词条预览渲染', () => {
  const render = (props) => renderToString(createSSRApp({ render: () => h(KookTagPreview, props) }))

  it('支持纯色、渐变色、默认无色、空词条以及深浅两套 KOOK 主题', async () => {
    const solid = await render({ name: '𝒗3 ⋆ 玩小帅', color: '#a855f7', sampleNick: '玩神老板', dark: true })
    expect(solid).toContain('is-dark')
    expect(solid).toContain('𝒗3 ⋆ 玩小帅')
    expect(solid).toContain('玩神老板')
    expect(solid).toContain('#a855f7')

    const gradient = await render({ name: '𝒗6 ⋆ 玩神', color: '#f59e0b', colorEnd: '#ef4444', dark: false })
    expect(gradient).toContain('is-light')
    expect(gradient).toContain('is-gradient')
    expect(gradient).toContain('linear-gradient')

    const uncolored = await render({ name: '𝒗4 ⋆ 玩大仙', color: '' })
    expect(uncolored).toContain(DEFAULT_KOOK_ROLE_COLOR)

    const empty = await render({ name: '   ' })
    expect(empty).toContain('未设置词条')
  })
})
