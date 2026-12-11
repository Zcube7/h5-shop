// 陪玩服务单：派单 → 接单 → 报单 → 驳回 → 再报单 → 确认；各角色能看到什么、能做什么
import { spawnSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { ApiError, ERR } from '../src/api/errors.js'
import { sha256 } from '../src/mock/sha256.js'
import { expectErr, setup } from './helpers.js'

const PNG = 'data:image/png;base64,iVBORw0KGgo='

function fresh() {
  const env = setup({ catalog: 'new' })
  env.kefu = env.as('kefu1')
  env.d1 = env.as('dashou1')
  env.d2 = env.as('dashou2')
  env.shop('GET', '/shop/info') // 第一次请求时生成演示数据
  return env
}

/** 买家下一单英雄联盟代练（带账号密码），付款 */
function boostOrder(env) {
  const g = env.read('goods').find((x) => x.title === '英雄联盟 · 段位代练')
  const o = env.create(g.id, 3, { form: ['艾欧尼亚', '钻石', '123456789', 'pw-secret', '微信 abc'] })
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

  it('商城不填下单信息也能下服务单（演示值补上），数量不能低于起购数', () => {
    const env = fresh()
    const g = env.read('goods').find((x) => x.title === '英雄联盟 · 段位代练')
    expectErr(() => env.create(g.id, 1), ERR.BAD_REQUEST)
    const o = env.create(g.id, 3)
    expect(o.form.find((f) => f.label === '游戏区服').value).toBe('微信区')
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
    expect(b.form.find((f) => f.label === '游戏密码').value).toBe('pw-secret')

    env.d1('POST', '/admin/booster/report', { orderId: id, text: '打完了', images: [PNG] })
    expectErr(() => env.d1('POST', '/admin/booster/report', { orderId: id, text: '再报' }), ERR.STATE)
    env.kefu('POST', '/admin/orders/reject-report', { orderId: id, reason: '缺截图' })
    b = env.d1('GET', '/admin/booster/order', { id })
    expect(b.lastReject.reason).toBe('缺截图')
    env.d1('POST', '/admin/booster/report', { orderId: id, text: '补好了' })

    const done = env.kefu('POST', '/admin/orders/confirm', { orderId: id })
    expect(done.status).toBe('completed')
    expectErr(() => env.as('kefu2')('POST', '/admin/orders/confirm', { orderId: id }), ERR.STATE) // 第二个人再确认
    expect(done.reports).toHaveLength(2)
    expect(done.reports[0].images).toHaveLength(1)
    expect(done.form.find((f) => f.label === '游戏密码').value).toBe('')

    const buyer = env.shop('GET', '/orders/detail', { id })
    expect(buyer.report.text).toBe('补好了')
    expect(buyer).not.toHaveProperty('boosterId')
    expect(buyer.cs.name).toBe('小美')

    // 收入：3 星 × 15 元 × 20%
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
  it('越权返回 403', () => {
    const env = fresh()
    expectErr(() => env.d1('GET', '/admin/orders/list'), ERR.FORBIDDEN)
    expectErr(() => env.kefu('GET', '/admin/goods/list'), ERR.FORBIDDEN)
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
