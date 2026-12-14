import { describe, expect, it } from 'vitest'
import { filterBoardOrders, rosterPairs } from '../src/admin/utils/dispatchBoard.js'

const pair = {
  id: 'AB-813', status: 'assigned', goods: { title: '机密组队', optionGroup: '常驻单', optionLabel: '988W' },
  buyer: { id: '10021', nickname: '小舟' }, cs: { name: '小美' },
  boosters: [{ id: 's1', name: '夜神' }, { id: 's2', name: '小鹿' }],
  preferredBoosters: [{ id: 's1', name: '夜神' }, { id: 's3', name: 'Cloud' }],
}
const legacy = {
  id: 'old', status: 'serving', userId: '10022',
  booster: { id: 's4', name: '北辰' }, preferredBooster: { id: 's2', name: '小鹿' },
}
const columns = {
  confirming: [{ id: 'done' }],
  serving: [legacy],
  assigned: [pair],
  dispatching: [
    { id: 'vip', stateAt: 200, buyer: { vipLevel: 2 } },
    { id: 'waiting', stateAt: 100 },
  ],
}
const ids = (filters) => filterBoardOrders(columns, filters).map((o) => o.id)

describe('派单台固排搭档', () => {
  it('按双向绑定列出每组一次，离线也显示，昵称相同的打手按编号区分', () => {
    const roster = [
      { id: 'a', name: '同名', partner: { id: 'c' } },
      { id: 'b', name: '同名', partner: { id: 'd' } },
      { id: 'c', online: false, partner: { id: 'a' } },
      { id: 'd', partner: { id: 'b' } },
    ]
    expect(rosterPairs(roster)).toEqual([[roster[0], roster[2]], [roster[1], roster[3]]])
  })

  it('不从双人派单或单向记录推断固排', () => {
    expect(rosterPairs(pair.boosters)).toEqual([])
    expect(rosterPairs([{ id: 'a', partner: { id: 'b' } }, { id: 'b', partner: null }])).toEqual([])
  })
})

describe('客服派单台筛选', () => {
  it('全员接单后进入待开始队列，支持按打手和关键词筛选', () => {
    const booking = { ...pair, id: 'reservation', status: 'awaitingStart' }
    const all = { ...columns, awaitingStart: [booking] }
    expect(filterBoardOrders(all)[3]).toBe(booking)
    expect(filterBoardOrders(all, { status: 'awaitingStart', boosterId: 's3', keyword: '机密' })).toEqual([booking])
    expect(filterBoardOrders(all, { status: 'assigned' })).toEqual([pair])
  })

  it('按流程合并，保留各组排队顺序，不改动源数据', () => {
    const before = structuredClone(columns)
    expect(ids()).toEqual(['vip', 'waiting', 'AB-813', 'old', 'done'])
    expect(ids({ status: 'dispatching', keyword: '  ' })).toEqual(['vip', 'waiting'])
    expect(ids({ keyword: '保988W', boosterId: 's2' })).toEqual([pair.id])
    expect(filterBoardOrders(undefined)).toEqual([])
    expect(filterBoardOrders({ assigned: [pair] })).toEqual([pair])
    expect(columns).toEqual(before)
  })

  it('可搜单号、商品、套餐展示名、买家、客服和两组打手，不区分大小写', () => {
    for (const keyword of ['ab-81', '机密', '常驻单', ' 保988w ', '小舟', '10021', '小美', '夜神', 'CLOUD']) {
      expect(ids({ keyword }), keyword).toEqual([pair.id])
    }
    expect(ids({ keyword: '小鹿' })).toEqual([pair.id, legacy.id])
    expect(ids({ keyword: '北辰' })).toEqual([legacy.id])
    expect(ids({ keyword: '10022' })).toEqual([legacy.id])
  })

  it('打手筛选包含实际和意向，兼容单人记录，同一人匹配多次也只显示一单', () => {
    expect(ids({ boosterId: 's1' })).toEqual([pair.id])
    expect(ids({ boosterId: 's2' })).toEqual([pair.id, legacy.id])
    expect(ids({ boosterId: 's3' })).toEqual([pair.id])
    expect(ids({ boosterId: 's4' })).toEqual([legacy.id])
    const minimal = [{ id: 'one', boosterId: 's2' }, { id: 'two', boosterIds: ['s1', 's2'] }]
    expect(filterBoardOrders({ serving: minimal }, { boosterId: 's2' })).toEqual(minimal)
    expect(ids({ boosterId: 's2', status: 'assigned', keyword: '小舟' })).toEqual([pair.id])
    expect(ids({ boosterId: 's2', status: 'serving', keyword: '小舟' })).toEqual([])
    expect(ids({ boosterId: 's4', status: 'assigned', keyword: '小舟' })).toEqual([])
  })
})
