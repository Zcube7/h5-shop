import { describe, expect, it, vi } from 'vitest'
import { expectErr, setupDemoServices } from './helpers.js'

const board = '/admin/booster/workbench'
const status = '/admin/me/status'

describe('打手个人接单状态', () => {
  it('休息和下班都暂停接单，保留已有订单；网页开关可以重新切换', () => {
    const env = setupDemoServices()
    const me = env.as('dashou1')
    const { id } = env.staffOf('dashou1')
    const existing = env.read('orders')
    const active = me('GET', board).me.active
    expect(active).toBeGreaterThan(0)
    for (const shift of ['break', 'on', 'off']) {
      expect(me('POST', status, { shift }).online).toBe(shift === 'on')
      env.api = env.make()
      expect(me('GET', board).me).toMatchObject({ shift, active, online: shift === 'on' })
      expect(env.read('orders')).toEqual(existing)
    }

    me('POST', status, { games: ['df-war'] })
    expect(me('GET', board).me.shift).toBe('off')
    for (const request of [env.admin, env.as('kefu1')]) {
      const row = request('GET', '/admin/staff/list').find((s) => s.id === id)
      expect(row.online).toBe(false)
      expect(row).not.toHaveProperty('shift')
      expect(row).not.toHaveProperty('offDuty')
      expectErr(() => request('GET', board), 403)
      expectErr(() => request('POST', status, { shift: 'on', id }), 403)
    }
    me('POST', status, { online: true })
    expect(me('GET', board).me.shift).toBe('on')
    me('POST', status, { online: false })
    expect(me('GET', board).me.shift).toBe('break')
  })

  it('拒绝无效或矛盾的状态，个人资料改为接单中时清除下班标记', () => {
    const env = setupDemoServices()
    const me = env.as('dashou1')
    me('POST', status, { shift: 'off' })
    for (const data of [{ shift: 'invalid' }, { shift: null }, { shift: 'off', online: true }, { online: 'false' }]) {
      expectErr(() => me('POST', status, data), 400)
    }
    expect(me('GET', board).me.shift).toBe('off')
    me('POST', '/admin/me/profile', { online: true })
    me('POST', '/admin/me/profile', { online: false })
    expect(me('GET', board).me.shift).toBe('break')
  })

  it('转岗或停用后重新上岗，旧的下班标记不再生效', () => {
    const env = setupDemoServices()
    const me = env.as('dashou1')
    const { id, username, name, games } = env.staffOf('dashou1')
    me('POST', status, { shift: 'off' })
    for (const role of ['cs', 'booster']) env.admin('POST', '/admin/staff/save', { role, id, username, name, games })
    expect(me('GET', board).me).toMatchObject({ online: false, shift: 'break' })
    me('POST', status, { shift: 'off' })
    env.admin('POST', '/admin/staff/status', { id, status: 'disabled' })
    expect(env.staffOf('dashou1')).not.toHaveProperty('offDuty')
  })
})

it('今日和本月以北京时间确认完成为准，双人单按个人分成计算，售后通过不计', () => {
  vi.stubEnv('TZ', 'Asia/Shanghai')
  try {
    const env = setupDemoServices()
    env.clock = Date.parse('2026-12-18T00:05:00+08:00')
    const first = env.staffOf('dashou1').id
    const second = env.staffOf('dashou2').id
    const order = {
      goods: { deliverMode: 'service' }, status: 'completed', amount: 101, ratio: 100,
      deliveredAt: Date.parse('2026-12-18T00:00:00+08:00'), boosterIds: [first, second],
    }
    env.write('orders', [
      { ...order, id: 'today' },
      { ...order, id: 'yesterday', boosterIds: [first], deliveredAt: order.deliveredAt - 1 },
      { ...order, id: 'last-month', deliveredAt: Date.parse('2026-11-30T23:59:59+08:00') },
      { ...order, id: 'refunded', status: 'refunded' },
    ])
    expect(env.as('dashou1')('GET', board, { id: second })).toMatchObject({
      me: { id: first }, today: { done: 1, income: 51 }, month: { done: 2, income: 152 },
    })
    expect(env.as('dashou2')('GET', board)).toMatchObject({ today: { done: 1, income: 50 }, month: { done: 1, income: 50 } })
    expect(env.as('dashou3')('GET', board)).toMatchObject({ today: { done: 0, income: 0 }, month: { done: 0, income: 0 } })
  } finally { vi.unstubAllEnvs() }
})
