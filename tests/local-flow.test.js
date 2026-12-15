import { randomUUID } from 'node:crypto'
import { readdirSync } from 'node:fs'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { localShop } from './local-helpers.js'

const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKu8AAAAASUVORK5CYII='
const partner = '/admin/booster/partner'
const hall = '/admin/booster/hall'
const board = '/admin/booster/workbench'
const dispatch = '/admin/orders/dispatch'
const create = '/orders/create'
const send = (api, path, body, headers) => api.request(path, { method: 'POST', body, headers })
const credentials = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}

async function accounts(shop) {
  const admin = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '管理员' })
  async function employee(username, name, role) {
    const password = randomUUID()
    const api = shop.client()
    const { id } = await admin.post('/admin/staff/save', { username, name, role, password, games: ['df-top'] })
    await api.post('/admin/login', { username, password })
    await api.post('/admin/me/password', { oldPassword: password, newPassword: randomUUID() })
    if (role === 'booster') await api.post('/admin/me/status', { online: true })
    return { ...api, id, name }
  }
  const cs = await employee('support', '客服', 'cs')
  const a = await employee('player_a', '小林', 'booster')
  const b = await employee('player_b', '小江', 'booster')
  const buyer = shop.client()
  const other = shop.client()
  await buyer.post('/auth/register', credentials('buyer_a'))
  await other.post('/auth/register', credentials('buyer_b'))
  return { admin, cs, a, b, buyer, other }
}

// 共用同一个版本竞争派单，一方尝试双人、另一方尝试单人。若单人先成功，客服用最新版本改派。
async function assignPair(admin, cs, order, boosterIds) {
  const body = { orderId: order.id, version: order.version }
  const results = await Promise.all([
    send(cs, dispatch, { ...body, boosterIds }),
    send(admin, dispatch, { ...body, boosterIds: [boosterIds[0]] }),
  ])
  expect(results.map((r) => r.code).sort()).toEqual([0, 409])
  const assigned = results.find((r) => r.code === 0).data
  expect(assigned.version).toBe(order.version + 1)
  if (assigned.boosterIds.length === 2) return assigned
  return cs.post(dispatch, { ...body, version: assigned.version, boosterIds })
}

async function checkImage(client, url, allowed) {
  const response = await client.file(url)
  const bytes = Buffer.from(await response.arrayBuffer())
  expect(response.status).toBe(allowed ? 200 : 404)
  if (allowed) {
    expect(response.headers.get('content-type')).toContain('image/png')
    expect(bytes.toString('base64')).toBe(png.split(',')[1])
  }
}

it('本机六账号联调：并发预约与派单、固排接单、报单重审、会员权益和售后跨重启保持一致', async () => {
  const shop = await localShop()
  try {
    const { admin, cs, a, b, buyer, other } = await accounts(shop)
    const boosterIds = [a.id, b.id]
    const product = () => buyer.get('/goods/detail', { id: 'top-02' })
    const before = await product()
    const offer = before.options.find((o) => o.id === 'p11')
    const info = { contactType: 'qq', contact: 'contact-2736', gameId: 'game-8475', teamCode: 'team-6832' }
    const input = {
      goodsId: before.id, optionId: offer.id, quantity: 1, expectedAmount: offer.price,
      form: ['PC 国服'], preferredBoosterIds: boosterIds, ...info,
    }
    const key = { 'Idempotency-Key': randomUUID() }
    const [order, retry] = await Promise.all([buyer.post(create, input, key), buyer.post(create, input, key)])
    const { id: orderId } = order
    const detail = () => cs.get('/admin/orders/detail', { id: orderId })
    const mine = () => buyer.get('/orders/detail', { id: orderId })
    const vip = async () => (await buyer.get('/user/profile')).vip
    expect(retry.id).toBe(orderId)
    expect(order).toMatchObject({ ...info, version: 1, paidAt: null, status: 'dispatching' })
    expect((await buyer.get('/orders/counts')).all).toBe(1)
    expect((await send(buyer, create, { ...input, teamCode: 'other' }, key)).code).toBe(409)
    expect((await other.request('/orders/detail?id=' + orderId)).code).toBe(404)
    expect((await a.get(hall)).orders).toEqual([])

    await a.post(partner + '/invite', { boosterId: b.id })
    await b.post(partner + '/respond', { boosterId: a.id, accept: true })
    const panel = await cs.get('/admin/workbench/cs')
    expect(panel.boosters.find((s) => s.id === a.id)).toMatchObject({ hasLogin: true, partner: { id: b.id, name: b.name } })
    const released = await cs.post('/admin/orders/release', { orderId, size: 2, expectedAmount: order.amount })
    const applications = await Promise.all([
      send(a, hall + '/apply', { orderId, mode: 'pair', partnerId: b.id, version: released.version }),
      send(b, hall + '/apply', { orderId, mode: 'pair', partnerId: a.id, version: released.version }),
    ])
    expect(applications.map((r) => r.code).sort()).toEqual([0, 409])
    const waiting = await detail()
    expect(waiting.hallCount).toBe(2)
    expect(waiting.version).toBe(released.version + 1)
    expect(waiting.hallGroups).toHaveLength(1)
    const lobby = (await a.get(hall)).orders[0]
    expect(lobby).toMatchObject({ version: waiting.version, count: 2, mine: 'pair', named: true })
    for (const k of Object.keys(info)) expect(lobby).not.toHaveProperty(k)

    const assigned = await assignPair(admin, cs, waiting, boosterIds)
    expect(assigned.boosterIds).toEqual(boosterIds)
    expect((await send(a, '/admin/booster/accept', { orderId, version: waiting.version })).code).toBe(409)
    const accepted = await Promise.all([a, b].map((api) => api.post('/admin/booster/accept', { orderId, version: assigned.version })))
    expect(accepted.map((o) => o.status).sort()).toEqual(['assigned', 'awaitingStart'])
    for (const receipt of accepted) {
      for (const k of Object.keys(info)) expect(receipt).not.toHaveProperty(k)
    }
    expect((await vip()).spent).toBe(0)
    const ready = await detail()
    const expectedAssignment = { status: ready.status, stateAt: ready.stateAt, ids: boosterIds }
    const serving = await cs.post('/admin/orders/start', { orderId, expectedAssignment })
    expect(serving).toMatchObject({ status: 'serving', paidAt: null })
    expect(await vip()).toMatchObject({ level: 1, spent: order.amount, active: true })
    expect((await product()).sales).toBe(before.sales + 1)
    const change = { orderId, version: serving.version, teamCode: 'new-code-112' }
    const updated = await buyer.post('/orders/team-code', change)
    expect(updated.version).toBe(serving.version + 1)
    expect((await send(cs, '/admin/orders/team-code', change)).code).toBe(409)
    const teamCode = 'cs-code-392'
    await cs.post('/admin/orders/team-code', { orderId, version: updated.version, teamCode })
    for (const api of [a, b]) {
      const active = (await api.get(board)).tabs.serving[0]
      expect(active).toMatchObject({ gameId: info.gameId, teamCode, acceptedCount: 2 })
      expect(active).not.toHaveProperty('contact')
    }
    const report = { orderId, text: '已完成，附结算截图', images: [png] }
    // 第一张已写入文件，第二张解码失败。订单状态、版本、文件记录和磁盘必须一起回滚。
    const reportPath = '/admin/booster/report'
    const beforeReport = await detail()
    const invalid = await send(a, reportPath, { ...report, images: [png, 'data:image/png;base64,iVBORw0KGgo='] })
    expect(invalid.code).toBe(400)
    expect(await detail()).toMatchObject({ status: 'serving', version: beforeReport.version, reports: [] })
    expect(shop.db.load('images')).toEqual([])
    expect(readdirSync(join(shop.root, 'uploads'))).toEqual([])
    const submitted = await a.post(reportPath, report)
    expect(submitted.status).toBe('confirming')
    expect(submitted).not.toHaveProperty('teamCode')
    const file = submitted.reports[0].images[0]
    expect(file).toMatch(/^\/api\/files\//)
    await shop.restart()
    expect((await detail()).status).toBe('confirming')
    await Promise.all([a, b, cs, admin].map((api) => checkImage(api, file, true)))
    await Promise.all([buyer, other, shop.client()].map((api) => checkImage(api, file, false)))
    expect((await send(cs, '/admin/orders/confirm', { orderId })).code).toBe(403)
    await admin.post('/admin/orders/reject-report', { orderId, reason: '请补充局数' })
    expect((await b.get(board)).tabs.serving[0].lastReject.reason).toBe('请补充局数')
    await b.post(reportPath, { orderId, text: '已补充服务记录', images: [file] })
    const done = await admin.post('/admin/orders/confirm', { orderId })
    expect(done).toMatchObject({ status: 'completed', teamCode: '', gameId: info.gameId })
    expect(done.reports).toHaveLength(2)
    expect((await mine()).report.images).toEqual([file])
    await Promise.all([checkImage(buyer, file, true), checkImage(other, file, false)])
    expect((await buyer.post(create, input, key)).teamCode).toBe('')
    const incomes = await Promise.all([a, b].map(async (api) => (await api.get(board)).month.income))
    expect(incomes[0] + incomes[1]).toBe(done.split)
    const exported = await admin.get('/admin/orders/export')
    const records = JSON.stringify([done.events, exported, shop.db.sql.prepare('SELECT * FROM audit_logs').all()])
    for (const text of [info.contact, info.gameId, info.teamCode, change.teamCode, teamCode]) expect(records).not.toContain(text)

    // 达到 VIP1 后固定两个成员，并验证跨商品每周折扣只能占用一次，取消后恢复。
    const family = await buyer.post('/user/vip-family', { boosterIds })
    expect(family.members.map((m) => m.id)).toEqual(boosterIds)
    const fun = (id) => buyer.get('/goods/detail', { id }).then((g) => g.options[0])
    expect((await fun('top-03')).rate).toBe(97)
    const bonus = await buyer.post(create, { ...info, goodsId: 'top-03', optionId: 'p01', form: ['PC 国服'] })
    expect(bonus.goods).toMatchObject({ weeklyBenefit: true, rate: 97 })
    expect((await fun('top-02')).rate).toBe(100)
    await buyer.post('/orders/cancel', { orderId: bonus.id })
    expect((await fun('top-02')).rate).toBe(97)
    await buyer.post('/orders/refund', { orderId, reason: '申请售后' })
    await cs.post('/admin/orders/review', { orderId, approve: true })
    await shop.restart()
    expect(await mine()).toMatchObject({ status: 'refunded', paidAt: null, teamCode: '' })
    expect(await vip()).toMatchObject({ spent: 0, level: 0 })
    expect((await buyer.get('/user/vip-family')).members.map((m) => m.id)).toEqual(boosterIds)
    expect((await product()).sales).toBe(before.sales)
    expect((await a.get(board)).month.income).toBe(0)
    expect((await b.get(board)).month.income).toBe(0)
  } finally {
    await shop.close()
  }
}, 90000)
