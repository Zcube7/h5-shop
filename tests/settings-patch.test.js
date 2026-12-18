import { describe, expect, it, vi } from 'vitest'
import { reactive } from 'vue'
import { kookApi, settingsApi } from '../src/admin/api/index.js'
import { useKookSettings } from '../src/admin/utils/useSettingsPatch.js'
import { useVipRoles } from '../src/admin/utils/useVipRoles.js'
import { changedSettings, rebaseDraft, shopDraft, withSettingsBase } from '../src/utils/settingsPatch.js'
import { expectErr, setup } from './helpers.js'

vi.mock('../src/admin/api/index.js', () => ({
  settingsApi: { get: vi.fn(), save: vi.fn() },
  kookApi: { vipRoles: vi.fn() },
}))
vi.mock('element-plus', () => ({ ElMessage: { success: vi.fn(), info: vi.fn() } }))

function shopForm({ notice, vipTags, vipThresholds }) {
  return structuredClone({ notice, vipTags, vipThresholds })
}

function settings() {
  const { admin } = setup({ catalog: 'new' })
  const get = () => admin('GET', '/admin/settings')
  const post = data => admin('POST', '/admin/settings', JSON.parse(JSON.stringify(data)))
  const save = (patch, base) => post(withSettingsBase(patch, base))
  const initial = save({ kook: { roleGuildId: '100', vipRoleIds: { 3: '103' } } }, get())
  return { initial, get, post, save }
}

describe('VIP 与 KOOK 两个设置入口', () => {
  it('首次读取和刷新都不改手动配色、不恢复已清空的映射，只有主动匹配才写入草稿', async () => {
    const { initial } = settings()
    const shop = reactive(shopForm(initial))
    const picker = useVipRoles(shop)
    const role = { id: '103', name: 'VIP3', color: '#334455', colorEnd: '' }
    kookApi.vipRoles.mockResolvedValue({ guildId: '100', tokenConfigured: true, roles: [role], matched: { 3: role } })
    await picker.loadVipRoles('100')
    expect(changedSettings(shopDraft(shop), initial)).toEqual({})
    picker.pickKookRole(2, undefined)
    shop.vipTags[2].name = role.name
    shop.vipTags[2].color = '#112233'
    await picker.loadVipRoles('100')
    expect(shop.vipTags[2]).toMatchObject({ roleId: '', color: '#112233' })
    picker.matchVipRoles()
    expect(shop.vipTags[2]).toMatchObject({ roleId: '103', color: role.color })
  })

  it('候选列表只用最新请求的目标服务器，拒绝 KOOK 回退服和迟到的旧响应', async () => {
    const { initial } = settings()
    const shop = reactive(shopForm(initial))
    const picker = useVipRoles(shop)
    const other = { guildId: '200', tokenConfigured: true, roles: [{ id: '202' }], matched: { 2: { id: '202' } } }
    const stale = Promise.withResolvers()
    kookApi.vipRoles.mockReturnValueOnce(stale.promise).mockResolvedValueOnce(other)
    const first = picker.loadVipRoles('200')
    await picker.loadVipRoles('100')
    stale.resolve(other)
    await first
    expect(picker.kookRoles).toMatchObject({ guildId: '100', roles: [], error: true, loading: false })
    picker.matchVipRoles()
    expect(changedSettings(shopDraft(shop), initial)).toEqual({})
  })

  it('编辑公告或词条样式不会提交身份组，清空映射后不被旧页面恢复', () => {
    const { initial, save } = settings()
    const shop = shopForm(initial)
    expect(changedSettings(shopDraft(shop), initial)).toEqual({})
    const cleared = save({ kook: { vipRoleIds: { 3: '' } } }, initial)
    expect(cleared.vipTags[2].roleId).toBe('')
    expect(changedSettings(shopDraft(shopForm(cleared)), cleared)).toEqual({})
    shop.notice = '新公告'
    expect(changedSettings(shopDraft(shop), initial)).toEqual({ notice: '新公告' })
    shop.vipTags[2].name = '新标题'
    const patch = changedSettings(shopDraft(shop), initial)
    expect(patch.kook).toBeUndefined()
    expect(patch.vipTags.every(t => !('roleId' in t))).toBe(true)
    const result = save(patch, initial)
    expect(result.vipTags[2]).toMatchObject({ name: '新标题', roleId: '' })
  })

  it('不同等级的修改可合并，同档冲突整份拒绝，重载保留其他修改', () => {
    const { initial, get, save } = settings()
    const shop = shopForm(initial)
    shop.vipTags[2].roleId = '203'
    shop.vipTags[3].roleId = '204'
    shop.vipTags[2].color = '#112233'
    shop.notice = '本地草稿'
    const remote = save({ kook: { vipRoleIds: { 3: '303' } } }, initial)
    const draft = shopDraft(shop)
    const patch = changedSettings(draft, initial)
    expect(patch.kook).toEqual({ vipRoleIds: { 3: '203', 4: '204' } })
    expectErr(() => save(patch, initial), 409)
    expect(get().notice).toBe(initial.notice)
    const refreshed = rebaseDraft(draft, initial, remote)
    expect(refreshed.vipTags[2].color).toBe('#112233')
    expect(refreshed.notice).toBe('本地草稿')
    const retry = changedSettings(refreshed, remote)
    expect(retry.kook).toEqual({ vipRoleIds: { 4: '204' } })
    save({ kook: { vipRoleIds: { 5: '305' } } }, remote)
    expect(save(retry, remote).kook.vipRoleIds).toMatchObject({ 3: '303', 4: '204', 5: '305' })
  })

  it('换服务器与改映射互相检测冲突，重载不携带另一服的身份组', () => {
    const { initial, save } = settings()
    const switchGuild = { kook: { roleGuildId: '200', vipRoleIds: { 3: '' } } }
    const changeRole = { kook: { vipRoleIds: { 4: '404' } } }
    const changed = save(changeRole, initial)
    expectErr(() => save(switchGuild, initial), 409)
    const local = { ...switchGuild.kook, vipCardContent: '本地贺卡' }
    expect(rebaseDraft(local, initial.kook, changed.kook)).toMatchObject({
      roleGuildId: '100', vipRoleIds: { 3: '103', 4: '404' }, vipCardContent: '本地贺卡',
    })
    const switched = save({ kook: { roleGuildId: '200', vipRoleIds: { 3: '', 4: '' } } }, changed)
    expectErr(() => save({ kook: { vipRoleIds: { 1: '101' } } }, changed), 409)
    const shop = shopForm(changed)
    shop.vipTags[0].roleId = '101'
    expect(rebaseDraft(shopDraft(shop), changed, switched).kook.vipRoleIds[1]).toBe('')
  })

  it('旧版整份 Tag、无基线或缺少服务器基线的写入都不能覆盖新值', () => {
    const { initial, post, save, get } = settings()
    const patch = { kook: { vipRoleIds: { 3: '303' } } }
    const incomplete = withSettingsBase(patch, initial)
    delete incomplete.expectedSettings['kook.roleGuildId']
    expectErr(() => post(incomplete), 409)
    save(patch, initial)
    for (const payload of [
      { vipTags: initial.vipTags },
      { kook: { vipRoleIds: initial.kook.vipRoleIds } },
      { kook: { roleGuildId: '200' } },
      { kook: { roleSyncEnabled: true } },
      withSettingsBase({ vipTags: initial.vipTags }, initial),
      withSettingsBase({ kook: { roleSyncEnabled: true } }, initial),
    ]) expectErr(() => post(payload), 409)
    expect(get().kook).toMatchObject({ roleGuildId: '100', vipRoleIds: { 3: '303' } })
    expect(post({ notice: '无关设置' }).notice).toBe('无关设置')
  })

  it('相同字段的门槛和词条冲突后仅舍弃冲突项', () => {
    const { initial, save } = settings()
    const remote = shopForm(initial)
    remote.vipTags[2].name = '服务端'
    remote.vipThresholds[1]++
    const result = save(changedSettings(shopDraft(remote), initial), initial)
    const local = shopForm(initial)
    local.vipTags[2].name = '本地'
    local.vipTags[2].color = '#112233'
    local.vipThresholds[1] += 2
    local.vipThresholds[2]++
    const draft = shopDraft(local)
    expectErr(() => save(changedSettings(draft, initial), initial), 409)
    const retry = rebaseDraft(draft, initial, result)
    expect(retry.vipTags[2]).toMatchObject({ name: '服务端', color: '#112233' })
    expect(retry.vipThresholds[1]).toBe(remote.vipThresholds[1])
    expect(retry.vipThresholds[2]).toBe(local.vipThresholds[2])
  })

  it('请求发出后继续编辑的文案保留在草稿，不混入上一次保存', async () => {
    const { initial, post, get } = settings()
    const form = reactive(structuredClone(initial.kook))
    const welcome = useKookSettings(form, ['welcomeEnabled', 'welcomeGuildId', 'welcomeContent', 'welcomeImage'])
    const response = Promise.withResolvers()
    settingsApi.save.mockImplementationOnce(data => response.promise.then(() => post(data)))
    form.welcomeContent = '第一版'
    const pending = welcome.submit()
    form.welcomeContent = '第二版'
    response.resolve()
    await pending
    expect(get().kook.welcomeContent).toBe('第一版')
    expect(welcome.saved.welcomeContent).toBe('第一版')
    expect(form.welcomeContent).toBe('第二版')
  })

  it('KOOK 同页的分区独立提交，冲突显示并重载，其他草稿保留', async () => {
    const { initial, get, post, save } = settings()
    settingsApi.get.mockImplementation(get)
    settingsApi.save.mockImplementation(post)
    const form = reactive(structuredClone(initial.kook))
    const roles = useKookSettings(form, ['roleGuildId', 'roleSyncEnabled', 'vipRoleIds', 'vipCardContent'])
    const reports = useKookSettings(form, ['reportDailyEnabled', 'reportWeeklyEnabled'])
    form.vipCardContent = '本地贺卡'
    form.vipRoleIds[3] = '203'
    form.reportDailyEnabled = true
    save({ kook: { vipRoleIds: { 3: '303' } } }, initial)
    await reports.submit()
    expect(settingsApi.save.mock.lastCall[0].kook).toEqual({ reportDailyEnabled: true })
    expect(form.vipRoleIds[3]).toBe('203')
    expect(roles.saved.vipRoleIds[3]).toBe('103')
    form.reportWeeklyEnabled = true
    await roles.submit()
    expect(roles.conflict.value).toBe(true)
    expect(form.vipRoleIds[3]).toBe('203')
    await roles.submit(true)
    expect(roles.conflict.value).toBe(false)
    expect(form.vipRoleIds[3]).toBe('303')
    expect(form.vipCardContent).toBe('本地贺卡')
    expect(form.reportWeeklyEnabled).toBe(true)
    await roles.submit()
    expect(settingsApi.save.mock.lastCall[0].kook).toEqual({ vipCardContent: '本地贺卡' })
    expect(get().kook.reportWeeklyEnabled).toBe(false)
  })
})
