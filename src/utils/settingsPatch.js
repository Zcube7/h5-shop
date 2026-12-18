// 只比较本次要写的字段。身份组 ID 属于指定服务器，切换服务器时必须同时核对所有身份组。
const maps = ['vipRoleIds', 'boosterRoleIds']
const roles = [...maps, 'csRoleId', 'extraStaffRoleIds']
const scoped = [...roles, 'roleGuildId', 'roleSyncEnabled']
const own = (o, key) => Object.hasOwn(o || {}, key)
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b)
const styles = tags => tags.map(({ name, color, colorEnd }) => ({ name, color, colorEnd }))
const diff = (draft, base) => Object.fromEntries(Object.entries(draft).filter(([key, value]) => !same(value, base[key])))

// 设置页的词条外观和身份组分别提交，编辑名称或颜色不会动到角色。
export function shopDraft(form) {
  const { vipTags, ...shop } = form
  const vipRoleIds = Object.fromEntries(vipTags.map((tag, i) => [i + 1, tag.roleId || '']))
  return { ...shop, vipTags: styles(vipTags), kook: { vipRoleIds } }
}

export function changedSettings(draft, base) {
  const { kook, ...shop } = draft
  // vipTags 在读取时含 roleId，比较外观时排除它。
  const result = diff(shop, shop.vipTags ? { ...base, vipTags: styles(base.vipTags) } : base)
  if (kook) {
    const changed = diff(kook, base.kook)
    for (const field of maps) {
      if (!changed[field]) continue
      changed[field] = diff(changed[field], base.kook[field])
      if (!Object.keys(changed[field]).length) delete changed[field]
    }
    if (Object.keys(changed).length) result.kook = changed
  }
  return result
}

export function needsSettingsBase(patch) {
  return own(patch, 'vipTags') || scoped.some(key => own(patch.kook, key))
}

// expectedSettings 只含修改前的相关字段，服务端在写入事务里独立生成同一份清单进行比对。
function expectedFields(patch, base) {
  const result = {}
  for (const key of Object.keys(patch)) {
    if (key === 'expectedSettings' || key === 'kook') continue
    result[key] = key === 'vipTags' ? styles(base.vipTags) : base[key]
  }
  const k = patch.kook || {}
  const required = new Set(Object.keys(k))
  const legacyRoles = Array.isArray(patch.vipTags) && patch.vipTags.some(t => own(t, 'roleId'))
  if (legacyRoles) required.add('vipRoleIds')
  if (required.has('roleGuildId') || required.has('roleSyncEnabled')) {
    for (const key of scoped) required.add(key)
  }
  if (roles.some(key => required.has(key))) {
    required.add('roleGuildId')
    required.add('roleSyncEnabled')
  }
  for (const kind of ['cs', 'booster']) {
    if (required.has(kind + 'ChannelName')) required.add(kind + 'ChannelId')
  }
  for (const key of required) {
    const value = base.kook[key]
    if (maps.includes(key)) {
      // 改单档只比较该档；旧版整份 Tag 或改服务器、开关则比较全部档位。
      const full = own(k, 'roleGuildId') || own(k, 'roleSyncEnabled') || (key === 'vipRoleIds' && legacyRoles)
      for (const id of Object.keys(full ? value : k[key] || {})) result['kook.' + key + '.' + id] = value[id]
    } else result['kook.' + key] = value
  }
  return result
}

export function withSettingsBase(patch, base) {
  return { ...patch, expectedSettings: expectedFields(patch, base) }
}

export function matchesSettingsBase(patch, current) {
  const expected = patch.expectedSettings
  if (!expected || typeof expected !== 'object' || Array.isArray(expected)) return false
  return Object.entries(expectedFields(patch, current)).every(([key, value]) => own(expected, key) && same(value, expected[key]))
}

// 重新载入只舍弃与服务器冲突的草稿。换服后不得把原服务器的身份组带入新服。
export function rebaseDraft(draft, before, latest) {
  const result = {}
  const rolesChanged = scoped.some(key => !same(before[key], latest[key]))
  const changingGuild = own(draft, 'roleGuildId') && draft.roleGuildId !== before.roleGuildId
  const guildConflict = before.roleGuildId !== latest.roleGuildId || (changingGuild && rolesChanged)
  for (const key of Object.keys(draft)) {
    const local = draft[key]
    const incoming = latest[key]
    if ((guildConflict && scoped.includes(key)) || (key === 'roleSyncEnabled' && rolesChanged)) {
      result[key] = incoming
    } else if (key === 'kook' || maps.includes(key)) {
      result[key] = rebaseDraft(local, before[key], incoming)
    } else if (key === 'vipTags') {
      result[key] = local.map((item, i) => rebaseDraft(item, before[key][i], incoming[i]))
    } else if (key === 'vipThresholds') {
      result[key] = local.map((item, i) => same(before[key][i], incoming[i]) ? item : incoming[i])
    } else if (key.endsWith('ChannelName') && before[key.replace('Name', 'Id')] !== latest[key.replace('Name', 'Id')]) {
      result[key] = incoming
    } else {
      result[key] = same(before[key], incoming) ? local : incoming
    }
  }
  return result
}
