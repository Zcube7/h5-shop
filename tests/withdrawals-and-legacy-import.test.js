import { randomUUID } from 'node:crypto'
import { afterEach, describe, expect, it } from 'vitest'
import { SCHEMA_VERSION } from '../server/database.mjs'
import { applyLegacyImport, parseLegacyRows, planLegacyImport } from '../server/legacy-import.mjs'
import { demoFormValues } from '../src/utils/demoForm.js'
import { expectErr, setup } from './helpers.js'
import { localShop } from './local-helpers.js'

const credentials = (username) => {
  const password = 'pw-' + randomUUID().slice(0, 12)
  return { username, password, confirmPassword: password }
}

describe('打手余额、线下提现流转与手机号权限隔离（假后端与共用业务层）', () => {
  it('报单经管理员审核完成后自动入余额；支持打手申请、客服/管理员打款或退回、直接登记打款、仅管理员冲正及售后扣回', () => {
    const env = setup({ catalog: 'new' })
    env.admin('GET', '/admin/me')
    env.write('orders', [])
    const cs = env.as('kefu1')
    const booster = env.as('dashou1')
    const dashou1 = env.staffOf('dashou1')

    // 管理员与客服可给打手录入手机号，买家端不可见，打手本人不能越权改手机号
    cs('POST', '/admin/staff/booster', { id: dashou1.id, phone: '13812345678' })
    expect(cs('GET', '/admin/staff/list', { keyword: '1381234' }).map((s) => s.id)).toEqual([dashou1.id])
    expect(env.admin('GET', '/admin/staff/list', { keyword: '13812345678' })[0].phone).toBe('13812345678')
    expect(JSON.stringify(env.shop('GET', '/boosters'))).not.toContain('13812345678')
    expect(JSON.stringify(env.shop('GET', '/goods/detail', { id: 'g1010' }))).not.toContain('13812345678')
    expectErr(() => booster('POST', '/admin/me/profile', { name: dashou1.name, phone: '13900001111' }), 403)
    expectErr(() => cs('POST', '/admin/staff/booster', { id: env.staffOf('dashou2').id, phone: '13812345678' }), 409)

    // 下单（线下结算服务单直接进入待派单）→ 派单 → 接单 → 开始服务 → 报单（此时尚未进可提现余额）
    const form = demoFormValues(env.shop('GET', '/goods/detail', { id: 'g1010' }).form)
    const order = env.create('g1010', 1, { form })
    cs('POST', '/admin/orders/dispatch', { orderId: order.id, boosterIds: [dashou1.id], note: '' })
    const accepted = booster('POST', '/admin/booster/accept', { orderId: order.id })
    cs('POST', '/admin/orders/start', {
      orderId: order.id,
      expectedAssignment: { status: 'awaitingStart', stateAt: accepted.stateAt, ids: [dashou1.id] },
    })
    booster('POST', '/admin/booster/report', { orderId: order.id, text: '已顺利完成本局任务', images: [] })
    expect(booster('GET', '/admin/booster/workbench').ledger.balance).toBe(0)

    // 管理员确认完成 → 分成自动进打手可提现余额
    const completed = env.admin('POST', '/admin/orders/confirm', { orderId: order.id })
    const expectedSplit = Math.round((completed.amount * completed.ratio) / 100)
    expect(expectedSplit).toBeGreaterThan(1000)
    expect(booster('GET', '/admin/booster/workbench').ledger).toMatchObject({
      orderIncome: expectedSplit,
      totalIncome: expectedSplit,
      balance: expectedSplit,
      availableAmount: expectedSplit,
      lockedAmount: 0,
      withdrawnAmount: 0,
    })

    // 路径A：打手申请部分提现 → 锁定 → 客服退回 → 再次申请 → 客服确认已打款
    const part1 = 500
    const applied1 = booster('POST', '/admin/booster/withdrawals/apply', { amount: part1, payeeInfo: '微信 wx_d1' })
    expect(applied1.ledger).toMatchObject({ lockedAmount: part1, balance: expectedSplit - part1 })
    expect(cs('GET', '/admin/withdrawals/pending-count').pending).toBe(1)

    cs('POST', '/admin/withdrawals/reject', { id: applied1.id, reason: '请补充收款实名' })
    expect(booster('GET', '/admin/booster/withdrawals').ledger).toMatchObject({ lockedAmount: 0, balance: expectedSplit })

    const applied2 = booster('POST', '/admin/booster/withdrawals/apply', { amount: part1, payeeInfo: '微信 wx_d1（张三）' })
    cs('POST', '/admin/withdrawals/pay', { id: applied2.id, note: '微信已转账' })
    expect(booster('GET', '/admin/booster/withdrawals').ledger).toMatchObject({
      lockedAmount: 0,
      withdrawnAmount: part1,
      balance: expectedSplit - part1,
    })

    // 路径B：客服直接登记线下打款核销剩余全部余额
    const rest = expectedSplit - part1
    const directRec = cs('POST', '/admin/withdrawals/record', {
      staffId: dashou1.id, amount: rest, payeeInfo: '支付宝', note: '当面结清',
    })
    expect(directRec.ledger).toMatchObject({ balance: 0, withdrawnAmount: expectedSplit })
    expectErr(() => booster('POST', '/admin/booster/withdrawals/apply', { amount: 100 }), 409)

    // 误点冲正：客服无权冲正（403），仅管理员可冲正退回余额
    expectErr(() => cs('POST', '/admin/withdrawals/void', { id: directRec.id, reason: '想撤回' }), 403)
    env.admin('POST', '/admin/withdrawals/void', { id: directRec.id, reason: '误操作，实际未转出' })
    expect(booster('GET', '/admin/booster/withdrawals').ledger).toMatchObject({
      balance: rest,
      withdrawnAmount: part1,
    })

    // 售后联动：完成后发起售后 → 未结审期间冻结该单分成不可提现；同意售后 → 扣回分成，已提过的部分呈负数待抵扣
    cs('POST', '/admin/orders/aftersale', { orderId: order.id, reason: '顾客反馈补偿退款' })
    const frozen = booster('GET', '/admin/booster/withdrawals').ledger
    expect(frozen.refundingIncome).toBe(expectedSplit)
    expect(frozen.availableAmount).toBe(rest - expectedSplit) // -part1 < 0，不可再提
    expectErr(() => booster('POST', '/admin/booster/withdrawals/apply', { amount: 100 }), 409)

    cs('POST', '/admin/orders/review', { orderId: order.id, approve: true, reason: '' })
    const afterRefund = booster('GET', '/admin/booster/withdrawals').ledger
    expect(afterRefund).toMatchObject({
      orderIncome: 0,
      totalIncome: 0,
      withdrawnAmount: part1,
      balance: -part1,
      availableAmount: -part1,
    })
    expect(env.admin('GET', '/admin/withdrawals/overview').negativeCount).toBe(1)
  })
})

describe('真实 SQLite v13 升级与旧系统陪玩数据分级匹配导入', () => {
  let shop
  afterEach(async () => {
    await shop?.close()
    shop = null
  })

  it('建库即为 v13；支持多级匹配、跨角色保留、未命中自动补建、提现锁定转待打款、客服隔离店主账目及二次幂等导入', async () => {
    shop = await localShop()
    const { db } = shop
    expect(db.sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
    expect(SCHEMA_VERSION).toBe(13)

    const admin = shop.client()
    const owner = await admin.post('/admin/setup', { ...credentials('wanzi_admin'), name: '丸子' })
    await admin.post('/admin/staff/save', { ...credentials('douzi_cs'), name: '豆子', role: 'cs', contact: '客服微信 ws-kf' })
    const bXiaochuang = await admin.post('/admin/staff/booster', { name: '小闯', rank: '魔王', games: ['df-secret'] })
    const bKk1 = await admin.post('/admin/staff/booster', { name: 'Kk', rank: '魔王', games: ['df-secret'] })
    const bKk2 = await admin.post('/admin/staff/booster', { name: 'KK', rank: '魔王', games: ['df-secret'] })
    const bLuohai = await admin.post('/admin/staff/booster', { name: 'Yz.の御用-落海', rank: 'PRO', games: ['df-secret'] })
    const bMuzhou = await admin.post('/admin/staff/booster', { name: '慕洲', rank: 'PRO', games: ['df-secret'] })

    // 模拟已绑定的 KOOK 资料（含 Kk～ 用户名消歧）
    await admin.post('/admin/staff/kook', { id: bKk1.id, kookId: '379830373' })
    await admin.post('/admin/staff/kook', { id: bKk2.id, kookId: '2409264579' })
    db.sql.prepare("UPDATE settings SET doc = json_set(doc, '$.kook.guildId', '260217') WHERE id = 1").run()
    const putKp = db.sql.prepare(`INSERT INTO kook_profiles(guild_id, kook_id, source, nickname, username, identify_num, in_guild, synced_at)
      VALUES('260217', ?, 'guild:260217', ?, ?, '0001', 1, ?)`)
    putKp.run('379830373', '玩神✨Kk', 'Kk～', Date.now())
    putKp.run('2409264579', '玩神✨KK', '爱哭鬼', Date.now())

    const sheet = [
      ['数据唯一编号', '陪玩编号', '陪玩昵称', '性别', '陪玩状态', '手机号', '订单收入', '累计收入', '提现锁定', '成功提现', '剩余可提现'],
      ['2300019123791416\t', 'P0002', '丸子', '男', '在职', '16622816152', '398250.05', '398250.05元', '0元', '199140.24元', '199109.81元'],
      ['2300021494907090\t', 'P0265', '豆子', '女', '在职', '15011033517', '0', '0元', '0元', '0元', '0元'],
      ['2300021716600394\t', 'P0303', '小闯-魔王', '男', '在职', '18204881430', '345.39', '345.39元', '0元', '345.39元', '0元'],
      ['2300021456293222\t', 'P0257', 'Kk～', '男', '在职', '13272908607', '4199.14', '4199.14元', '0元', '4199.14元', '0元'],
      ['2300019224356148\t', 'P0033', '落海', '男', '在职', '13886120316', '43936.34', '43936.34元', '0元', '43936.34元', '0元'],
      ['2300020515158916\t', 'P0108', '万慕洲', '男', '在职', '17386391911', '31313.96', '31313.96元', '0元', '28900.24元', '2413.72元'],
      ['2300021843733476\t', 'P0332', '刀刀', '女', '在职', '18404198846', '91.08', '91.08元', '91.08元', '0元', '0元'],
      ['2300019131224377\t', 'P0030', 'ee\u2006e', '男', '在职', '18635943682', '9061.25', '9061.25元', '0元', '9061.25元', '0元'],
    ]

    const parsed = parseLegacyRows(sheet)
    expect(parsed).toHaveLength(8)
    expect(parsed.find((r) => r.employeeNo === 'P0030').name).toBe('eee')

    const plan = planLegacyImport(db, parsed, { aliasMap: { P0108: bMuzhou.id } })
    expect(plan.matched).toHaveLength(6)
    expect(plan.created).toHaveLength(2) // 刀刀、eee 自动补建
    expect(plan.matched.find((m) => m.row.employeeNo === 'P0257').staff.id).toBe(bKk1.id)
    expect(plan.matched.find((m) => m.row.employeeNo === 'P0033').staff.id).toBe(bLuohai.id)

    const result = applyLegacyImport(db, plan, 1700000000000)
    expect(result).toMatchObject({ matched: 6, created: 2, lockedCreated: 1 })

    // 校验管理员/客服角色未被篡改，且客服公开 contact 未被写入手机号
    const staffList = await admin.get('/admin/staff/list')
    const wanzi = staffList.find((s) => s.id === owner.id)
    expect(wanzi).toMatchObject({ role: 'admin', employeeNo: 'P0002', phone: '16622816152' })
    const douzi = staffList.find((s) => s.name === '豆子')
    expect(douzi).toMatchObject({ role: 'cs', employeeNo: 'P0265', phone: '15011033517', contact: '客服微信 ws-kf' })
    expect(staffList.find((s) => s.id === bXiaochuang.id)).toMatchObject({ employeeNo: 'P0303', gender: 'male', rank: '魔王' })

    // 全店账务总览分文不差
    const ovAll = await admin.get('/admin/withdrawals/overview')
    expect(ovAll.totalIncome).toBe(plan.totals.totalIncome)
    expect(ovAll.totalLocked).toBe(9108)
    expect(ovAll.totalWithdrawn).toBe(plan.totals.withdrawnAmount)
    expect(ovAll.totalBalance).toBe(plan.totals.remainAmount)
    expect(ovAll.counts.pending).toBe(1)

    // 客服只能看打手的余额与手机号，看不到管理员丸子的 19.9 万余额与手机号
    const csClient = shop.client()
    await csClient.post('/admin/login', { username: 'douzi_cs', password: '' }).catch(() => {})
    // 先改临时密码登录客服
    await admin.post('/admin/staff/reset-password', { id: douzi.id, password: 'temp-password-1' })
    await csClient.post('/admin/login', { username: 'douzi_cs', password: 'temp-password-1' })
    await csClient.post('/admin/me/password', { oldPassword: 'temp-password-1', newPassword: 'new-password-2' })

    const ovCs = await csClient.get('/admin/withdrawals/overview')
    expect(ovCs.totalBalance).toBe(241372) // 仅含打手慕洲 2413.72 元，不含管理员丸子 199109.81 元
    expect((await csClient.request('/admin/withdrawals/record', {
      method: 'POST',
      body: { staffId: owner.id, amount: 1000 },
    })).code).toBe(403)

    // 客服处理刀刀的旧系统提现锁定单 WL-P0332 → 之后二次执行导入仍保持幂等，不会重建锁定单
    await csClient.post('/admin/withdrawals/pay', { id: 'WL-P0332', note: '已线下转给刀刀' })
    const plan2 = planLegacyImport(db, parsed)
    expect(plan2.matched).toHaveLength(8)
    expect(plan2.created).toHaveLength(0)
    const res2 = applyLegacyImport(db, plan2, 1700000050000)
    expect(res2).toMatchObject({ matched: 8, created: 0, lockedCreated: 0 })
    const ovAfter = await admin.get('/admin/withdrawals/overview')
    expect(ovAfter.counts.pending).toBe(0)
    expect(ovAfter.counts.paid).toBe(1)
    expect(ovAfter.totalWithdrawn).toBe(plan.totals.withdrawnAmount + 9108)
  }, 30_000)
})
