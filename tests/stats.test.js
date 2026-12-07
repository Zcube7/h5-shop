// 经营数据（纯函数）用手算的小样本核对；元 ↔ 分换算
import { describe, expect, it } from 'vitest'
import { activityOf, summarizeByUser, userSpendDetail, usersOverview, vipLevelOf, vipProgress } from '../src/mock/stats.js'
import { DAY } from '../src/mock/util.js'
import { centsToYuan, yuanToCents } from '../src/utils/money.js'

const T = [10000, 50000, 200000] // ¥100 / ¥500 / ¥2000
const NOW = new Date(2026, 10, 20, 12, 0, 0).getTime()

describe('VIP 定级', () => {
  it('门槛边界：刚好达到就升级', () => {
    expect([0, 9999, 10000, 49999, 50000, 199999, 200000, 9e9].map((s) => vipLevelOf(s, T))).toEqual([0, 0, 1, 1, 2, 2, 3, 3])
  })

  it('升级进度：还差多少；满级不再提示', () => {
    expect(vipProgress(12000, T)).toMatchObject({ level: 1, name: 'VIP1', nextLevel: 2, nextName: 'VIP2', need: 38000 })
    expect(vipProgress(0, T)).toMatchObject({ level: 0, name: '普通', need: 10000 })
    expect(vipProgress(250000, T)).toMatchObject({ level: 3, nextLevel: null, nextName: '', need: 0 })
  })
})

// 小样本：A 买 2 单；B 1 单（另有 1 单已退款）；C 没买过；D 1 单退款中（仍算消费）+ 1 单取消
const order = (userId, status, amount, daysAgo, extra = {}) => ({
  userId,
  status,
  amount,
  createdAt: NOW - daysAgo * DAY,
  paidAt: status === 'pending' || status === 'cancelled' ? null : NOW - daysAgo * DAY + 60000,
  goods: { categoryId: extra.cat || 'c1' },
  ...extra,
})
const users = [
  { id: 'A', joinedAt: NOW - 40 * DAY },
  { id: 'B', joinedAt: NOW - 10 * DAY },
  { id: 'C', joinedAt: NOW - 5 * DAY },
  { id: 'D', joinedAt: NOW - 100 * DAY },
]
const orders = [
  order('A', 'completed', 6000, 35),
  order('A', 'completed', 5000, 3),
  order('B', 'completed', 10000, 2),
  order('B', 'refunded', 3000, 1),
  order('D', 'refunding', 9999, 50),
  order('D', 'cancelled', 50000, 60),
]

describe('用户指标', () => {
  it('按用户汇总：退款完成的不算消费，退款中的算', () => {
    const m = summarizeByUser(orders)
    expect(m.get('A')).toMatchObject({ spent: 11000, spendCount: 2, refundCount: 0 })
    expect(m.get('B')).toMatchObject({ spent: 10000, spendCount: 1, refundCount: 1, refundAmount: 3000 })
    expect(m.get('D')).toMatchObject({ spent: 9999, spendCount: 1 })
    expect(m.get('C')).toBeUndefined()
    expect(m.get('A').firstAt).toBe(NOW - 35 * DAY)
    expect(m.get('A').lastAt).toBe(NOW - 3 * DAY)
  })

  it('付费率、ARPPU、复购率、VIP 分层', () => {
    const ov = usersOverview(users, orders, T, NOW)
    expect(ov.totalUsers).toBe(4)
    expect(ov.newUsers30).toBe(2) // B、C
    expect(ov.payingUsers).toBe(3) // A、B、D
    expect(ov.payRate).toBe(0.75)
    expect(ov.totalSpent).toBe(30999)
    expect(ov.arppu).toBe(10333) // 30999 / 3 四舍五入
    expect(ov.repeatRate).toBeCloseTo(1 / 3) // 只有 A 买了 2 单以上
    const [normal, v1, v2, v3] = ov.levels
    expect(normal).toMatchObject({ users: 2, spent: 9999 }) // C、D
    expect(v1).toMatchObject({ users: 2, spent: 21000, avg: 10500 }) // A、B
    expect(v1.share).toBeCloseTo(21000 / 30999)
    expect(v2.users + v3.users).toBe(0)
    // 近 30 天：A 的 5000、B 的 10000；D 那单是 50 天前
    expect(v1).toMatchObject({ spent30: 15000, buyers30: 2 })
    expect(normal).toMatchObject({ spent30: 0, buyers30: 0 })
  })

  it('改门槛后重新定级', () => {
    const ov = usersOverview(users, orders, [5000, 10000, 11000], NOW)
    expect(ov.levels.map((l) => l.users)).toEqual([1, 1, 1, 1]) // C / D / B / A
  })

  it('活跃情况', () => {
    const m = summarizeByUser(orders)
    expect(activityOf(m.get('A'), NOW)).toBe('active30')
    expect(activityOf(m.get('D'), NOW)).toBe('silent30')
    expect(activityOf({ spendCount: 0 }, NOW)).toBe('never')
  })

  it('单个用户：近 6 个月按月汇总、常买分类 Top 3', () => {
    const mine = [
      order('A', 'completed', 1000, 0, { cat: 'c1' }),
      order('A', 'completed', 2000, 0, { cat: 'c2' }),
      order('A', 'refunded', 9000, 0, { cat: 'c3' }),
      order('A', 'completed', 500, 400, { cat: 'c4' }), // 超出 6 个月：不进月度，但算常买分类
    ]
    const d = userSpendDetail(mine, [{ id: 'c1', name: '会员订阅' }, { id: 'c2', name: '游戏点卡' }], NOW)
    expect(d.monthly).toHaveLength(6)
    expect(d.monthly.at(-1)).toMatchObject({ label: '11月', amount: 3000, orders: 2 })
    expect(d.monthly.slice(0, 5).every((m) => m.amount === 0)).toBe(true)
    expect(d.topCategories.map((c) => [c.name, c.amount])).toEqual([
      ['游戏点卡', 2000],
      ['会员订阅', 1000],
      ['已删除的分类', 500],
    ])
  })
})

describe('元 ↔ 分', () => {
  it('按字符串换算，不受浮点误差影响', () => {
    expect(yuanToCents('19.9')).toBe(1990)
    expect(yuanToCents('0.05')).toBe(5)
    expect(yuanToCents('12')).toBe(1200)
    expect(yuanToCents(' 3.5 ')).toBe(350)
    expect(yuanToCents(1.1)).toBe(110)
    expect(yuanToCents('12.')).toBe(1200)
    for (const bad of ['', 'abc', '-1', '1.234', '1e3', null, undefined, '.5']) expect(yuanToCents(bad)).toBe(null)
  })

  it('往返一致', () => {
    for (let c = 0; c <= 20000; c++) expect(yuanToCents(centsToYuan(c))).toBe(c)
    expect(centsToYuan(1990)).toBe('19.90')
    expect(centsToYuan(5)).toBe('0.05')
    expect(centsToYuan('x')).toBe('')
  })
})
