// 商品、轮播、订单和打手专长都引用末级玩法 ID。全面战场直接承载商品。
const operations = [
  { id: 'df-secret', label: '机密', hue: 157, mark: '机' },
  { id: 'df-top', label: '绝密', hue: 202, mark: '绝' },
  { id: 'df-peak', label: '纵横巅峰赛', hue: 258, mark: '巅' },
  { id: 'df-blast', label: '黑潮爆破', hue: 326, mark: '潮', bannerId: 'b101' },
  { id: 'df-trio', label: '三三', hue: 183, mark: '三', bannerId: 'b102' },
]

export const SHOP_CATEGORIES = [
  ...operations.map((c) => ({ ...c, sectionId: 'operations', sectionName: '烽火地带', name: `烽火地带 · ${c.label}` })),
  { id: 'df-war', label: '全面战场', sectionId: 'warfare', sectionName: '全面战场', name: '全面战场', hue: 24, mark: '战', bannerId: 'b4' },
]

/** 导航只使用接口返回的可见玩法。整个板块都隐藏时不保留空入口。 */
export function groupSections(categories) {
  const sections = new Map()
  for (const category of categories) {
    const { sectionId, sectionName } = category
    if (!sectionId) continue
    if (!sections.has(sectionId)) sections.set(sectionId, { id: sectionId, name: sectionName, items: [] })
    sections.get(sectionId).items.push(category)
  }
  return [...sections.values()]
}
