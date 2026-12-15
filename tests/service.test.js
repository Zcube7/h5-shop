// 陪玩服务单：派单 → 接单 → 报单 → 驳回 → 再报单 → 确认；各角色能看到什么、能做什么
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { ApiError, ERR } from '../src/api/errors.js'
import { sha256 } from '../src/mock/sha256.js'
import { expectErr, setupDemoServices, startService } from './helpers.js'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function fresh() {
  const env = setupDemoServices()
  env.kefu = env.as('kefu1')
  env.d1 = env.as('dashou1')
  env.d2 = env.as('dashou2')
  return env
}

/** 买家下一单纵横巅峰赛按局代练（带账号密码），付款 */
function boostOrder(env) {
  const o = env.create('g1009', 3, { form: ['PC 国服', '钻石', '123456789', 'pw-secret', '微信 abc'] })
  env.pay(o.id)
  return o.id
}

describe('演示数据', () => {
  it('员工、派单台四列、打手 dashou1 的每个页签都有东西', () => {
    const env = fresh()
    expect(env.read('staff')).toHaveLength(9)
    const board = env.kefu('GET', '/admin/workbench/cs')
    for (const s of ['dispatching', 'assigned', 'serving', 'confirming']) expect(board.columns[s].length).toBeGreaterThan(0)
    expect(board.boosters.length).toBe(6)
    const wb = env.d1('GET', '/admin/booster/workbench')
    for (const k of ['assigned', 'serving', 'confirming', 'completed']) expect(wb.tabs[k].length).toBeGreaterThan(0)
    expect(wb.month.income).toBeGreaterThan(0)
    // 概览的团队一栏
    const dash = env.admin('GET', '/admin/dashboard', { days: 7 })
    expect(dash.team.boostersTotal).toBe(6)
    expect(dash.team.rank.length).toBeGreaterThan(0)
  })

  it('旧版客户端省略下单信息时补演示值，按局代练仍需 3 局起购', () => {
    const env = fresh()
    expect(env.shop('GET', '/goods/detail', { id: 'g1009' })).toMatchObject({ categoryId: 'df-peak', unit: '局', price: 1500, min: 3 })
    expectErr(() => env.create('g1009', 2), ERR.BAD_REQUEST)
    const o = env.create('g1009', 3)
    expect(o.form.find((f) => f.label === '游戏区服').value).toBe('PC 国服')
  })
})

describe('服务单流程', () => {
  it('派单 → 接单 → 报单 → 驳回 → 再报单 → 确认；账号密码只在进行中给打手看，完成后清除', () => {
    const env = fresh()
    const id = boostOrder(env)
    expect(env.shop('GET', '/orders/detail', { id }).status).toBe('dispatching')

    const d1 = env.staffOf('dashou1')
    env.kefu('POST', '/admin/orders/dispatch', { orderId: id, boosterId: d1.id, note: '晚上打' })
    let b = env.d1('GET', '/admin/booster/order', { id })
    expect(b.actions).toEqual(['accept', 'decline'])
    expect(b.form.some((f) => f.label === '游戏密码')).toBe(false) // 还没接单
    expect(b.form.some((f) => f.label === 'QQ / 微信')).toBe(false) // 仅客服
    expect(b).not.toHaveProperty('userId')
    expect(b).not.toHaveProperty('events')
    expectErr(() => env.d2('GET', '/admin/booster/order', { id }), ERR.NOT_FOUND) // 别人的单

    b = env.d1('POST', '/admin/booster/accept', { orderId: id })
    expect(b.status).toBe('awaitingStart')
    expect(b.form.some((f) => f.label === '游戏密码')).toBe(false)
    startService(env.kefu, id)
    b = env.d1('GET', '/admin/booster/order', { id })
    expect(b.form.find((f) => f.label === '游戏密码').value).toBe('pw-secret')

    env.d1('POST', '/admin/booster/report', { orderId: id, text: '打完了', images: [PNG] })
    expectErr(() => env.d1('POST', '/admin/booster/report', { orderId: id, text: '再报' }), ERR.STATE)
    expect(env.shop('GET', '/orders/detail', { id }).events.at(-1).text).toBe('正在结单')
    const rejected = env.admin('POST', '/admin/orders/reject-report', { orderId: id, reason: '缺截图' })
    expect(rejected.events.at(-1)).toMatchObject({ kind: 'reject', byId: env.staffOf('admin').id })
    expect(env.shop('GET', '/orders/detail', { id }).events.at(-1).text).toBe('打手继续服务')
    b = env.d1('GET', '/admin/booster/order', { id })
    expect(b.lastReject.reason).toBe('缺截图')
    env.d1('POST', '/admin/booster/report', { orderId: id, text: '补好了' })

    const done = env.admin('POST', '/admin/orders/confirm', { orderId: id })
    expect(done.status).toBe('completed')
    expect(done.events.at(-1)).toMatchObject({ kind: 'confirm', byId: env.staffOf('admin').id })
    expectErr(() => env.admin('POST', '/admin/orders/confirm', { orderId: id }), ERR.STATE)
    expect(done.reports).toHaveLength(2)
    expect(done.reports[0].images).toHaveLength(1)
    expect(done.form.find((f) => f.label === '游戏密码').value).toBe('')

    // 旧记录保留原有审核信息，用户重新查看时应统一显示为结单。
    const orders = env.read('orders')
    const events = orders.find(o => o.id === id).events
    const oldText = { report: '服务已完成，等待管理员核对', reject: '管理员要求打手继续服务', confirm: '管理员已确认服务完成' }
    for (const event of events) if (oldText[event.kind]) event.buyer = oldText[event.kind]
    env.write('orders', orders)
    const buyer = env.shop('GET', '/orders/detail', { id })
    expect(buyer.events.slice(-4).map(e => e.text)).toEqual(['正在结单', '打手继续服务', '正在结单', '已结单'])
    expect(buyer.report.text).toBe('补好了')
    expect(buyer).not.toHaveProperty('boosterId')
    expect(buyer.cs.name).toBe('小美')

    // 收入：3 局 × 15 元 × 20%
    expect(done.split).toBe(900)
    expect(done.incomeCounted).toBe(true)
    // 管理员改分成，收入跟着变
    const s = env.admin('POST', '/admin/orders/split', { orderId: id, orderType: 't1', ratio: 50 })
    expect(s.split).toBe(2250)
  })

  it('拒单、退单回到待派单；服务中申请退款打手暂停，拒绝退款后恢复', () => {
    const env = fresh()
    const id = boostOrder(env)
    const d1 = env.staffOf('dashou1')
    env.kefu('POST', '/admin/orders/dispatch', { orderId: id, boosterId: d1.id })
    expect(env.d1('POST', '/admin/booster/decline', { orderId: id, reason: '没空' })).toBe(true)
    expect(env.kefu('GET', '/admin/orders/detail', { id }).status).toBe('dispatching')

    env.kefu('POST', '/admin/orders/dispatch', { orderId: id, boosterId: d1.id })
    env.d1('POST', '/admin/booster/accept', { orderId: id })
    startService(env.kefu, id)
    env.shop('POST', '/orders/refund', { orderId: id, reason: '不想要了' })
    const b = env.d1('GET', '/admin/booster/order', { id })
    expect(b.paused).toBe(true)
    expect(b.stage).toBe('serving')
    expect(b.actions).toEqual([])
    env.kefu('POST', '/admin/orders/review', { orderId: id, approve: false, reason: '已在服务' })
    expect(env.d1('GET', '/admin/booster/order', { id }).status).toBe('serving')

    env.d1('POST', '/admin/booster/give-up', { orderId: id, reason: '打不动' })
    expect(env.kefu('GET', '/admin/orders/detail', { id }).boosterId).toBe('')
  })

  it('停用打手：登录失效，手上的单退回待派单', () => {
    const env = fresh()
    const id = boostOrder(env)
    const d1 = env.staffOf('dashou1')
    env.kefu('POST', '/admin/orders/dispatch', { orderId: id, boosterId: d1.id })
    env.d1('GET', '/admin/booster/workbench')
    const r = env.admin('POST', '/admin/staff/status', { id: d1.id, status: 'disabled' })
    expect(r.returned).toBeGreaterThan(0)
    expect(env.kefu('GET', '/admin/orders/detail', { id }).status).toBe('dispatching')
    expectErr(() => env.d1('GET', '/admin/booster/workbench'), ERR.UNAUTHORIZED)
  })
})

describe('权限', () => {
  it('客服可查看报单和截图，只有管理员可以确认或驳回，打手不能审核自己的报单', () => {
    const env = fresh()
    const orderId = boostOrder(env)
    env.kefu('POST', '/admin/orders/dispatch', { orderId, boosterId: env.staffOf('dashou1').id })
    env.d1('POST', '/admin/booster/accept', { orderId })
    startService(env.kefu, orderId)
    const submitted = env.d1('POST', '/admin/booster/report', { orderId, text: '服务记录', images: [PNG] })
    expect(submitted).toMatchObject({ status: 'confirming', actions: [] })
    for (const request of [env.kefu, env.admin]) {
      const detail = request('GET', '/admin/orders/detail', { id: orderId })
      expect(detail.reports).toMatchObject([{ text: '服务记录', images: [PNG] }])
      const list = request('GET', '/admin/orders/list', { status: 'confirming', keyword: orderId }).list
      const board = request('GET', '/admin/workbench/cs').columns.confirming
      for (const row of [detail, list.find((o) => o.id === orderId), board.find((o) => o.id === orderId)]) {
        expect(row).toMatchObject({ status: 'confirming', reports: [{ text: '服务记录' }] })
        expect(row.actions.includes('confirm')).toBe(request === env.admin)
        expect(row.actions.includes('reject')).toBe(request === env.admin)
      }
    }
    const before = env.read('orders').find((o) => o.id === orderId)
    for (const request of [env.kefu, env.as('kefu2'), env.d1]) {
      expectErr(() => request('POST', '/admin/orders/confirm', { orderId }), ERR.FORBIDDEN)
      expectErr(() => request('POST', '/admin/orders/reject-report', { orderId, reason: '请补充截图' }), ERR.FORBIDDEN)
    }
    expect(env.read('orders').find((o) => o.id === orderId)).toEqual(before)
    expect(env.admin('POST', '/admin/orders/confirm', { orderId }).status).toBe('completed')
  })

  it('越权返回 403', () => {
    const env = fresh()
    expectErr(() => env.d1('GET', '/admin/orders/list'), ERR.FORBIDDEN)
    expectErr(() => env.d1('GET', '/admin/goods/list'), ERR.FORBIDDEN)
    expectErr(() => env.kefu('POST', '/admin/goods/delete'), ERR.FORBIDDEN)
    expectErr(() => env.kefu('POST', '/admin/orders/split', { orderId: 'x' }), ERR.FORBIDDEN)
    expectErr(() => env.admin('GET', '/admin/booster/workbench'), ERR.FORBIDDEN)
    expect(env.kefu('GET', '/admin/staff/list').every((s) => s.role === 'booster' && !('salt' in s))).toBe(true)
  })

  it('每个角色调每个接口：要么成功，要么是正常的接口错误，不会崩', () => {
    for (const user of ['admin', 'kefu1', 'dashou1']) {
      const env = fresh()
      const call = env.as(user)
      for (const key of env.api.routeKeys()) {
        const [method, path] = key.split(' ')
        if (path === '/dev/reset' || path === '/admin/logout') continue
        try {
          if (path.startsWith('/admin/')) call(method, path, {})
          else env.shop(method, path, {})
        } catch (e) {
          if (!(e instanceof ApiError)) throw new Error(`${user} ${key}: ${e.stack}`)
        }
      }
    }
  }, 60_000)
})

describe('工具', () => {
  it('SHA-256 和 Node 自带的一致', async () => {
    const { createHash } = await import('node:crypto')
    for (const s of ['', 'abc', 'a'.repeat(55), 'a'.repeat(56), 'a'.repeat(64), '中文😀', 'x'.repeat(1000)]) {
      expect(sha256(s)).toBe(createHash('sha256').update(s).digest('hex'))
    }
  })

  it('不经过 Vite，直接用 Node 能导入假后端', () => {
    const script = [
      "const m = await import('./src/mock/server.js')",
      "const db = await import('./src/mock/db.js')",
      'const s = m.createMockServer({ storage: db.createMemoryStorage() })',
      "console.log(typeof s.handle('GET', '/shop/info'))",
    ].join(';')
    const r = spawnSync(process.execPath, ['--input-type=module', '-e', script], { encoding: 'utf8' })
    expect(r.stderr).toBe('')
    expect(r.stdout.trim()).toBe('object')
  })
})
