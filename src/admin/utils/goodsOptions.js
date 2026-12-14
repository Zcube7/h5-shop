import { centsToYuan, yuanToCents } from '@/utils/money'

export const VIP_TYPES = { fun: '趣味单', standard: '全价陪玩', other: '其他' }

// 订单按价位 ID 计算购买次数，改名、改价、移动价位都不能改变 ID。
export function newOption() {
  const id = Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join('-')
  return { id: 'p-' + id, label: '', yuan: '', limit: 0, dailyLimit: 0, weeklyLimit: 0, minVip: 0, vipType: '' }
}

export function groupOptions(options = []) {
  const groups = new Map()
  for (const o of options) {
    const name = o.group || ''
    if (!groups.has(name)) groups.set(name, { name, rows: [] })
    groups.get(name).rows.push({
      id: o.id,
      label: o.label,
      yuan: centsToYuan(o.price),
      limit: o.limit ?? 0,
      dailyLimit: o.dailyLimit ?? 0,
      weeklyLimit: o.weeklyLimit ?? 0,
      minVip: o.minVip ?? 0,
      vipType: o.vipType || '',
    })
  }
  return [...groups.values()]
}

export function flattenOptions(groups, original = []) {
  const options = groups.flatMap(({ name, rows }) =>
    rows.map(({ yuan, ...rest }) => ({ ...rest, group: name.trim(), label: rest.label.trim(), price: yuanToCents(yuan) })),
  )
  // 同一分组在原始价目表里可能分多段列出。只改文字、图片或金额时保留原顺序。
  const initial = groupOptions(original).flatMap((group) => group.rows)
  if (options.length !== initial.length || options.some((o, i) => o.id !== initial[i].id)) return options
  const byId = new Map(options.map((o) => [o.id, o]))
  return original.map((o) => byId.get(o.id))
}

export function validateGroups(groups) {
  const names = new Set()
  for (const [i, group] of groups.entries()) {
    const name = group.name.trim()
    if (names.has(name)) return `第 ${i + 1} 组与其他分组重名，请修改分组名称`
    names.add(name)
    const labels = new Set()
    for (const [j, row] of group.rows.entries()) {
      const location = `第 ${i + 1} 组第 ${j + 1} 档`
      const label = row.label.trim()
      if (!label) return `${location}请填写价位名称`
      if (labels.has(label)) return `${location}与同组其他价位重名`
      labels.add(label)
      const price = yuanToCents(row.yuan)
      if (!price || price > 9999999) return `${location}请填写 0.01 到 99999.99 元的售价，最多两位小数`
      if (![row.limit, row.dailyLimit, row.weeklyLimit].every((n) => Number.isSafeInteger(n) && n >= 0)) return `${location}限购数量需为非负整数`
    }
  }
  return ''
}
