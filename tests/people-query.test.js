// 工号、内部备注与后台按角色查询：字段隔离、校验、筛选、导出和生日月份。
import { beforeEach, describe, expect, it } from 'vitest'
import { boosterRankOrder } from '../src/constants/staff.js'
import { assignedBoosterIds } from '../src/mock/dispatch.js'
import { expectErr, setup } from './helpers.js'

let env
beforeEach(() => {
  env = setup({ catalog: 'new' })
  env.admin('GET', '/admin/me') // 第一次请求时生成演示数据
})
const ids = (rows) => rows.map((r) => r.id).sort()

describe('工号与内部备注', () => {
  it('工号去空白转大写，判重忽略大小写，格式和备注长度受限，只有管理员能改', () => {
    const dashou1 = env.staffOf('dashou1')
    const dashou2 = env.staffOf('dashou2')
    expect(env.admin('POST', '/admin/staff/note', { id: dashou1.id, employeeNo: ' ds-007 ', internalNote: ' 夜班为主 ' }))
      .toEqual({ id: dashou1.id, employeeNo: 'DS-007', internalNote: '夜班为主' })
    expectErr(() => env.admin('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: 'Ds-007', internalNote: '' }), 409)
    expectErr(() => env.admin('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: 'DS 008', internalNote: '' }), 400)
    expectErr(() => env.admin('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: 'A'.repeat(17), internalNote: '' }), 400)
    expectErr(() => env.admin('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: '', internalNote: '字'.repeat(201) }), 400)
    expectErr(() => env.as('kefu1')('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: 'X1', internalNote: '' }), 403)
    // 前导零保留，可以清空。
    expect(env.admin('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: '007', internalNote: '' }).employeeNo).toBe('007')
    expect(env.admin('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: '', internalNote: '' }).employeeNo).toBe('')
  })

  it('内部备注只在管理员的员工列表里出现，本人信息、客服列表和保存结果都不含', () => {
    const dashou1 = env.staffOf('dashou1')
    env.admin('POST', '/admin/staff/note', { id: dashou1.id, employeeNo: 'DS-001', internalNote: '仅管理员可见' })
    const me = env.as('dashou1')('GET', '/admin/me')
    expect(Object.keys(me).sort()).toEqual([
      'contact', 'createdAt', 'employeeNo', 'games', 'id', 'lastLoginAt', 'maxActive', 'name', 'online',
      'role', 'roleText', 'serverNow', 'shopName', 'status', 'username',
    ])
    expect(me.employeeNo).toBe('DS-001')
    for (const row of env.as('kefu1')('GET', '/admin/staff/list')) {
      expect(row).not.toHaveProperty('internalNote')
      expect(row).not.toHaveProperty('employeeNo')
    }
    expect(JSON.stringify(env.as('dashou1')('POST', '/admin/me/status', { online: true }))).not.toContain('仅管理员可见')
    const adminRow = env.admin('GET', '/admin/staff/list').find((r) => r.id === dashou1.id)
    expect(adminRow).toMatchObject({ employeeNo: 'DS-001', internalNote: '仅管理员可见' })
  })
})

describe('明星等级', () => {
  it('可以设为明星，排序最前，筛选可用；无效等级仍被拒绝', () => {
    const dashou6 = env.staffOf('dashou6')
    env.admin('POST', '/admin/staff/booster', { id: dashou6.id, rank: '明星' })
    expect(boosterRankOrder('明星')).toBeLessThan(boosterRankOrder('魔王'))
    expect(env.admin('GET', '/admin/staff/list', { rank: '明星' }).map((r) => r.id)).toEqual([dashou6.id])
    expectErr(() => env.admin('POST', '/admin/staff/booster', { id: dashou6.id, rank: '天王' }), 400)
  })
})

describe('员工筛选与导出', () => {
  it('管理员按角色、状态、专区、接单状态、等级、空位和工号关键字筛选', () => {
    const all = env.admin('GET', '/admin/staff/list')
    const boosters = all.filter((r) => r.role === 'booster')
    expect(ids(env.admin('GET', '/admin/staff/list', { role: 'booster' }))).toEqual(ids(boosters))
    expect(ids(env.admin('GET', '/admin/staff/list', { game: 'df-war' })))
      .toEqual(ids(boosters.filter((r) => r.games.includes('df-war'))))
    expect(ids(env.admin('GET', '/admin/staff/list', { online: 'off' })))
      .toEqual(ids(boosters.filter((r) => !r.online)))
    expect(ids(env.admin('GET', '/admin/staff/list', { rank: '魔王' }))).toEqual(ids(boosters.filter((r) => r.rank === '魔王')))
    expect(ids(env.admin('GET', '/admin/staff/list', { vacancy: '1' })))
      .toEqual(ids(boosters.filter((r) => r.status === 'active' && r.active < r.maxActive)))
    const target = env.staffOf('dashou3')
    env.admin('POST', '/admin/staff/note', { id: target.id, employeeNo: 'NO-3', internalNote: '' })
    expect(ids(env.admin('GET', '/admin/staff/list', { keyword: 'no-3' }))).toEqual([target.id])
    env.admin('POST', '/admin/staff/status', { id: target.id, status: 'disabled' })
    expect(ids(env.admin('GET', '/admin/staff/list', { status: 'disabled' }))).toEqual([target.id])
    expect(env.admin('GET', '/admin/staff/list', { status: 'active', vacancy: '1' }).some((r) => r.id === target.id)).toBe(false)
  })

  it('客服只看在职打手，角色和工号关键字对客服无效，打手专项条件可用', () => {
    const cs = env.as('kefu1')
    const rows = cs('GET', '/admin/staff/list', { role: 'admin' })
    expect(rows.length).toBeGreaterThan(0)
    expect(rows.every((r) => r.role === 'booster' && r.status === 'active')).toBe(true)
    const dashou2 = env.staffOf('dashou2')
    env.admin('POST', '/admin/staff/note', { id: dashou2.id, employeeNo: 'SECRET-2', internalNote: '' })
    expect(cs('GET', '/admin/staff/list', { keyword: 'secret' })).toEqual([])
    expect(ids(cs('GET', '/admin/staff/list', { keyword: dashou2.name }))).toEqual([dashou2.id])
    expect(cs('GET', '/admin/staff/list', { game: 'df-war' }).every((r) => r.games.includes('df-war'))).toBe(true)
  })

  it('导出与列表同条件；默认不含备注，勾选后才含；客服不能导出', () => {
    const dashou1 = env.staffOf('dashou1')
    env.admin('POST', '/admin/staff/note', { id: dashou1.id, employeeNo: 'DS-1', internalNote: '内部记录' })
    const plain = env.admin('GET', '/admin/staff/export', { role: 'booster' })
    const lines = plain.text.slice(1).split('\r\n')
    expect(lines[0]).toBe('工号,姓名,登录账号,角色,状态,KOOK,擅长专区,等级,接单状态,手上/上限,近30天完成,近30天收入,近30天派单,最近登录')
    expect(plain.count).toBe(env.admin('GET', '/admin/staff/list', { role: 'booster' }).length)
    expect(plain.text).not.toContain('内部记录')
    const full = env.admin('GET', '/admin/staff/export', { role: 'booster', withNote: '1' })
    expect(full.text.slice(1).split('\r\n')[0].endsWith(',内部备注')).toBe(true)
    expect(full.text).toContain('内部记录')
    expectErr(() => env.as('kefu1')('GET', '/admin/staff/export', {}), 403)
  })
})

describe('订单按派单人和打手查询', () => {
  it('下拉选项来自订单里出现过的人；页签数量跟随筛选', () => {
    const orders = env.read('orders')
    const options = env.as('kefu1')('GET', '/admin/orders/filter-options')
    expect(ids(options.dispatchers)).toEqual([...new Set(orders.map((o) => o.csId).filter(Boolean))].sort())
    expect(ids(options.boosters)).toEqual([...new Set(orders.flatMap(assignedBoosterIds))].sort())
    for (const o of [...options.dispatchers, ...options.boosters]) expect(Object.keys(o).sort()).toEqual(['id', 'name'])
    const csId = options.dispatchers[0].id
    const counts = env.admin('GET', '/admin/orders/counts', { csId })
    expect(counts.all).toBe(env.admin('GET', '/admin/orders/list', { csId, size: 100 }).total)
    expect(counts.all).toBe(orders.filter((o) => o.csId === csId).length)
    const boosterId = options.boosters[0].id
    expect(env.admin('GET', '/admin/orders/counts', { boosterId }).all)
      .toBe(orders.filter((o) => assignedBoosterIds(o).includes(boosterId)).length)
    expect(env.admin('GET', '/admin/orders/counts').all).toBe(orders.length)
  })
})

describe('用户按生日月份和手机号筛选', () => {
  it('本月、下月按北京时间计算，12 月的下月是 1 月；02-29 可选；列表显示生日', () => {
    const users = env.admin('GET', '/admin/users/list', { size: 100 }).list
    const [a, b, c] = users
    for (const [u, birthday] of [[a, '12-05'], [b, '01-10'], [c, '02-29']]) {
      env.admin('POST', '/admin/users/perks', { id: u.id, birthday, familyIds: env.admin('GET', '/admin/users/perks', { id: u.id }).familyIds })
    }
    // 北京时间 2026-12-15：本月 12 月，下月 1 月。
    env.clock = Date.UTC(2026, 11, 15, 4)
    env.token = '' // 拨动时钟后重新登录
    expect(ids(env.admin('GET', '/admin/users/list', { birthday: 'this', size: 100 }).list)).toEqual([a.id])
    expect(ids(env.admin('GET', '/admin/users/list', { birthday: 'next', size: 100 }).list)).toEqual([b.id])
    // UTC 12-31 20:00 已是北京时间 1 月 1 日。
    env.clock = Date.UTC(2026, 11, 31, 20)
    env.token = ''
    expect(ids(env.admin('GET', '/admin/users/list', { birthday: 'this', size: 100 }).list)).toEqual([b.id])
    expect(ids(env.admin('GET', '/admin/users/list', { birthday: 'next', size: 100 }).list)).toEqual([c.id])
    expect(ids(env.admin('GET', '/admin/users/list', { birthday: '02', size: 100 }).list)).toEqual([c.id])
    expect(env.admin('GET', '/admin/users/list', { size: 100 }).list.find((u) => u.id === c.id).birthday).toBe('02-29')
    const csv = env.admin('GET', '/admin/users/export', { birthday: '02' })
    expect(csv.count).toBe(1)
    expect(csv.text).toContain('02-29')
  })

  it('是否填写手机号把空值和空白都算未填，两种结果加起来等于全部', () => {
    const users = env.read('users')
    users[0].phone = '   '
    users[1].phone = '13800000000'
    env.write('users', users)
    const total = env.admin('GET', '/admin/users/list', { size: 100 }).total
    const yes = env.admin('GET', '/admin/users/list', { hasPhone: 'yes', size: 100 })
    const no = env.admin('GET', '/admin/users/list', { hasPhone: 'no', size: 100 })
    expect(yes.total + no.total).toBe(total)
    expect(ids(no.list)).toContain(users[0].id)
    expect(ids(yes.list)).toContain(users[1].id)
  })
})
