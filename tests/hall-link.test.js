import { describe, expect, it } from 'vitest'
import { hallBroadcast, hallLink, hallSizeOf, needsPair } from '../src/admin/utils/hallLink.js'

const href = 'https://cs:password@example.org/shop/h5/admin.html?as=kefu1&token=hidden#/work?key=private'
const order = {
  id: 'A/单号?1#', status: 'dispatching', quantity: 2, amount: 27600,
  goods: { title: '机密价目表', categoryId: 'df-secret', optionGroup: '常驻单', optionLabel: '988W', unit: '单' },
  buyer: { nickname: '买家昵称', phone: '买家手机' }, remark: '买家留言', dispatchNote: '内部备注',
  form: [{ label: '账号', value: '游戏账号' }], hallGroups: [{ members: [{ id: 's3', name: '报名者' }] }],
}
const a = { id: 's1', name: '小鹿' }
const b = { id: 's2', name: '夜神' }

describe('抢单大厅播报', () => {
  it.each([
    [1, [], '@全体成员'],
    [2, [], '@全体成员'],
    [1, [a], '@小鹿'],
    [2, [a], '@全体成员 @小鹿'],
    [2, [b, a], '@夜神 @小鹿'],
  ])('需要 %i 人，意向 %j 时只提醒 %s', (hallSize, preferredBoosters, expected) => {
    const text = hallBroadcast({ ...order, hallSize, preferredBoosters }, href)
    expect(text.split('\n')[0]).toBe(expected)
    expect(text).toContain('需 ' + hallSize + ' 人')
    expect(text.includes('定向通知')).toBe(preferredBoosters.length === hallSize)
  })

  it('兼容单人意向，保留部署子路径，清除登录参数、凭据和旧路由，不带买家或报名资料', () => {
    const url = 'https://example.org/shop/h5/admin.html#/b/hall/' + encodeURIComponent(order.id)
    expect(hallLink(order.id, href)).toBe(url)
    const text = hallBroadcast({ ...order, preferredBooster: a }, href)
    expect(text.split('\n')).toEqual([
      '@全体成员 @小鹿', '【抢单大厅】机密价目表', '常驻单 · 保988W', '2 单 · 订单金额 ¥276.00 · 需 2 人', url,
    ])
  })

  it('单陪默认一人，普通订单默认两人，两名意向打手或一组固排报名时不能降为一人', () => {
    const solo = { ...order, goods: { ...order.goods, optionGroup: '单陪' } }
    expect(hallSizeOf(solo)).toBe(1)
    expect(hallSizeOf(order)).toBe(2)
    expect(needsPair(order)).toBe(false)
    for (const patch of [{ preferredBoosters: [a, b] }, { hallGroups: [{ members: [a, b] }] }]) {
      const pair = { ...solo, ...patch, hallSize: 1 }
      expect(needsPair(pair)).toBe(true)
      expect(hallSizeOf(pair)).toBe(2)
    }
  })

  it('手动复制只包含订单金额及公开信息，不推断收款状态', () => {
    for (const preferredBoosters of [[], [a], [b, a]]) {
      const text = hallBroadcast({ ...order, preferredBoosters }, href)
      expect(text).toContain('订单金额 ¥276.00')
      expect(text).not.toMatch(/实付|待付款|买家|内部备注|游戏账号|报名者|password|token|as=|key=/)
    }
  })

  it('昵称、商品和套餐中的换行、提醒标签不能插入额外的点名或消息行', () => {
    const item = {
      ...order, hallSize: 1, preferredBooster: { ...a, name: '小鹿\r\n<@all>' },
      goods: { ...order.goods, title: '机密\n@全体成员', optionGroup: '常驻单\u2028< @成员>', optionLabel: '套餐\r<@other>', unit: '单\n<@all>' },
    }
    const content = hallBroadcast(item, href)
    expect(content).not.toMatch(/<\s*@|@全体成员|\r|\u2028/)
    const lines = content.split('\n')
    expect(lines).toHaveLength(5)
    expect(lines[0]).toMatch(/^@小鹿/)
    expect(lines[4]).toBe(hallLink(order.id, href))
  })
})
