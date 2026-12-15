import { describe, expect, it } from 'vitest'
import { adminRoutes } from '../src/mock/admin.js'
import { readBoosterInput } from '../src/mock/boosterProfiles.js'
import { createDb, createMemoryStorage } from '../src/mock/db.js'
import { buildInitialData } from '../src/mock/demo.js'
import { hallRoutes } from '../src/mock/hall.js'
import { createOrderService } from '../src/mock/orders.js'
import { buildDemoServices, mulberry32, normalizeRealGoods } from '../src/mock/seed.js'
import { shopRoutes } from '../src/mock/shop.js'
import { makeRandStr } from '../src/mock/util.js'
import { workRoutes, WORK_ROUTE_ROLES } from '../src/mock/work.js'
import { expectErr, START } from './helpers.js'

const details = { contactType: 'wechat', contact: 'buyer-123', gameId: 'game-456', teamCode: 'team-789' }
const image = '/api/files/a35f6141-5b86-4cd7-a4fe-4c155b35c83f'

// 身份由上层认证后注入。这里只检查真实版的业务规则和各个角色的返回字段。
function setup() {
  const db = createDb(createMemoryStorage())
  const data = buildInitialData(START)
  data.goods = data.goods.filter((g) => g.id === 'g1010').map(normalizeRealGoods)
  data.users[0].username = 'owner'
  data.users.push({ ...data.users[0], id: '10002', username: 'other' })
  data.settings.vipThresholds = [1000, ...data.settings.vipThresholds.slice(1)]
  const staff = (name) => data.staff.find((s) => s.username === name)
  staff('dashou4').passwordHash = null
  for (const [key, value] of Object.entries(data)) db.save(key, value)
  const ctx = {
    real: true, db, now: () => START, randStr: makeRandStr(mulberry32(21)),
    load: (key) => db.load(key, []), save: db.save, settings: () => db.load('settings'),
  }
  const svc = createOrderService(ctx)
  const routes = { ...shopRoutes(ctx, svc), ...adminRoutes(ctx, svc), ...workRoutes(ctx, svc), ...hallRoutes(ctx) }
  const as = (meta) => (key, input = {}) => routes[key](input, meta)
  const buyer = as({ userId: '10001' })
  const cs = as({ me: staff('kefu1') })
  const booster = as({ me: staff('dashou2') })
  const create = (patch) => buyer('POST /orders/create', { goodsId: 'g1010', form: ['PC'], ...details, ...patch })
  function start(orderId) {
    cs('POST /admin/orders/dispatch', { orderId, boosterId: staff('dashou2').id })
    const accepted = booster('POST /admin/booster/accept', { orderId })
    const expectedAssignment = { status: accepted.status, stateAt: accepted.stateAt, ids: [staff('dashou2').id] }
    cs('POST /admin/orders/start', { orderId, expectedAssignment })
  }
  return {
    db, staff, buyer, cs, booster, create, start, guest: as({}), other: as({ userId: '10002' }),
    admin: as({ me: staff('admin') }), noLogin: as({ me: staff('dashou4') }),
  }
}

function expectPrivate(row) {
  for (const key of Object.keys(details)) expect(row).not.toHaveProperty(key)
}

describe('正式店铺的预约与资料', () => {
  it('游客可浏览但不能借用 10001 的会员、订单和个人信息', () => {
    const { guest, buyer, create, start, other } = setup()
    const { id } = create()
    start(id)
    expect(buyer('GET /user/profile').vip.level).toBe(1)
    expect(guest('GET /goods/detail', { id: 'g1010' })).not.toHaveProperty('vip')
    expect(guest('GET /boosters').length).toBeGreaterThan(0)
    for (const key of ['GET /user/profile', 'GET /user/vip-family', 'GET /orders/list', 'POST /orders/create', 'POST /orders/refund']) {
      expectErr(() => guest(key, { orderId: id }), 401)
    }
    expectErr(() => other('GET /orders/detail', { id }), 404)
    expectErr(() => other('POST /orders/team-code', { orderId: id, teamCode: 'other', version: 1 }), 404)
  })

  it('只保留陪玩服务及非重复表单，拒绝非法联系方式和缺少的必填项', () => {
    const { admin, guest, create, db } = setup()
    const old = normalizeRealGoods(buildDemoServices(START).find((g) => g.id === 'g1009'))
    expect(old.deliver.form.map((f) => f.label)).toEqual(['游戏区服', '当前段位'])
    expect(JSON.stringify(old)).not.toMatch(/演示|密码/)
    const g = admin('GET /admin/goods/detail', { id: 'g1010' })
    expectErr(() => admin('POST /admin/goods/save', { ...g, deliver: { mode: 'card' } }), 400)
    g.deliver.form.push({ label: '游戏密码' }, { label: '组队码' }, { label: '微信' })
    admin('POST /admin/goods/save', g)
    expect(guest('GET /goods/detail', { id: g.id }).form.map((f) => f.label)).toEqual(['游戏区服'])
    for (const patch of [{ contactType: 'email' }, { contact: 123 }, { gameId: ' ' }, { teamCode: '码'.repeat(51) },
      { teamCode: undefined }, { form: [] }, { form: ['PC', 'extra'] }]) {
      expectErr(() => create(patch), 400)
    }
    expect(db.load('orders')).toEqual([])
    expect(create({ contactType: 'qq', gameId: ' ID ' })).toMatchObject({ gameId: 'ID', version: 1, status: 'dispatching' })
  })

  it('买家头像支持图片、已保存地址和清除，登录名不可修改', () => {
    const { buyer, staff } = setup()
    for (const avatar of ['data:image/png;base64,iVBORw0KGgo=', image, '']) {
      expect(buyer('POST /user/profile', { avatar, username: 'other' })).toMatchObject({ avatar, username: 'owner' })
      expect(buyer('GET /user/profile').avatar).toBe(avatar)
    }
    expect(readBoosterInput({ avatar: image }, staff('dashou2')).profile.avatar).toBe(image)
    for (const avatar of ['https://example.com/pic', image + '/other', 'data:image/svg+xml;base64,AA==']) {
      expectErr(() => buyer('POST /user/profile', { avatar }), 400)
    }
  })

  it('未开通账号的打手不能被预约、派单、报名或加入小窝', () => {
    const { buyer, create, cs, staff, noLogin, start } = setup()
    const boosterId = staff('dashou4').id
    expect(buyer('GET /boosters').find((s) => s.id === boosterId)?.status).toBe('offline')
    expect(buyer('GET /goods/detail', { id: 'g1010' }).boosters.some((s) => s.id === boosterId)).toBe(false)
    expectErr(() => create({ preferredBoosterIds: [boosterId] }), 409)
    const { id: orderId, amount } = create()
    expect(cs('GET /admin/workbench/cs').boosters.find((s) => s.id === boosterId).hasLogin).toBe(false)
    expectErr(() => cs('POST /admin/orders/dispatch', { orderId, boosterId }), 409)
    cs('POST /admin/orders/release', { orderId, size: 1, expectedAmount: amount })
    expectErr(() => noLogin('POST /admin/booster/hall/apply', { orderId, mode: 'solo' }), 409)
    start(orderId)
    const family = buyer('GET /user/vip-family')
    expect(family.eligible).toBe(true)
    expect(family.candidates.some((s) => s.id === boosterId)).toBe(false)
    expectErr(() => buyer('POST /user/vip-family', { boosterIds: [boosterId, staff('dashou2').id] }), 400)
  })

  it('敏感信息只进详情，组队码更新校验版本，打手只在本轮服务中能看 ID 和码', () => {
    const { buyer, create, cs, admin, booster, start, db } = setup()
    const { id, amount, version } = create()
    const orderId = id
    const change = { orderId, teamCode: 'new-team', version }
    expect(WORK_ROUTE_ROLES['POST /admin/orders/team-code']).toEqual(['admin', 'cs'])
    for (const [call, path] of [[buyer, '/orders'], [cs, '/admin/orders'], [admin, '/admin/orders']]) {
      expect(call('GET ' + path + '/detail', { id })).toMatchObject({ ...details, canEditTeamCode: true, version })
      const row = call('GET ' + path + '/list').list[0]
      expect(row.version).toBe(1)
      expectPrivate(row)
    }
    cs('POST /admin/orders/release', { orderId, size: 1, expectedAmount: amount })
    expectPrivate(cs('GET /admin/workbench/cs').columns.dispatching[0])
    expectPrivate(booster('GET /admin/booster/hall').orders[0])
    expectErr(() => buyer('POST /orders/team-code', { ...change, version: 8 }), 409)
    expectErr(() => buyer('POST /orders/team-code', { ...change, teamCode: '' }), 400)
    expect(buyer('POST /orders/team-code', change).teamCode).toBe(change.teamCode)
    start(id)
    expect(cs('POST /admin/orders/team-code', { ...change, teamCode: 'cs-team' }).teamCode).toBe('cs-team')
    const active = booster('GET /admin/booster/workbench').tabs.serving[0]
    expect(active).toMatchObject({ gameId: details.gameId, teamCode: 'cs-team', version })
    expect(active).not.toHaveProperty('contact')
    expect(active).not.toHaveProperty('contactType')
    const log = db.load('orders')[0].events.filter((e) => e.kind === 'teamCode')
    expect(log.map((e) => e.byId)).toEqual(['10001', cs('GET /admin/orders/detail', { id }).cs.id])
    const csv = cs('GET /admin/orders/export').text
    for (const raw of [details.contact, details.gameId, details.teamCode, change.teamCode, 'cs-team']) {
      expect(JSON.stringify(log) + csv).not.toContain(raw)
    }
    expectPrivate(booster('POST /admin/booster/report', { orderId, text: '完成' }))
    expectErr(() => cs('POST /admin/orders/team-code', change), 409)
    admin('POST /admin/orders/confirm', { orderId })
    expect(buyer('GET /orders/detail', { id })).toMatchObject({ ...details, teamCode: '', canEditTeamCode: false })
    expectErr(() => buyer('POST /orders/team-code', change), 409)
  })

  it('取消和同意售后时清空组队码，售后暂停时对打手隐藏', () => {
    const { buyer, create, cs, booster, start } = setup()
    expect(buyer('POST /orders/cancel', { orderId: create().id })).toMatchObject({ ...details, teamCode: '' })
    const { id: orderId } = create()
    start(orderId)
    expect(buyer('POST /orders/refund', { orderId })).toMatchObject({ canEditTeamCode: false, teamCode: details.teamCode })
    expectPrivate(booster('GET /admin/booster/order', { id: orderId }))
    expect(cs('POST /admin/orders/review', { orderId, approve: true })).toMatchObject({ ...details, teamCode: '' })
  })

  it('待接单和待开始时仍可改码，打手接单后必须等客服开工才可见，撤回立即失去访问权', () => {
    const { buyer, cs, create, staff, booster } = setup()
    const { id: orderId, version } = create()
    const boosterId = staff('dashou2').id
    cs('POST /admin/orders/dispatch', { orderId, boosterId })
    const detail = () => booster('GET /admin/booster/order', { id: orderId })
    expectPrivate(detail())
    expect(buyer('POST /orders/team-code', { orderId, teamCode: 'A', version }).teamCode).toBe('A')
    const { status, stateAt } = booster('POST /admin/booster/accept', { orderId })
    expect(status).toBe('awaitingStart')
    expectPrivate(detail())
    cs('POST /admin/orders/team-code', { orderId, teamCode: 'B', version })
    cs('POST /admin/orders/start', { orderId, expectedAssignment: { status, stateAt, ids: [boosterId] } })
    expect(detail()).toMatchObject({ teamCode: 'B', gameId: details.gameId })
    cs('POST /admin/orders/withdraw', { orderId, reason: '临时换人' })
    expectErr(detail, 404)
  })

  it('被驳回的截图只可在本轮报单中复用，不能引用其他订单的文件', () => {
    const { create, cs, start, booster, admin, db } = setup()
    const orderId = create().id
    start(orderId)
    const report = (url) => booster('POST /admin/booster/report', { orderId, text: '服务完成', images: [url] })
    const reject = () => admin('POST /admin/orders/reject-report', { orderId, reason: '请补充说明' })
    expectErr(() => report(image), 400)
    report('data:image/png;base64,iVBORw0KGgo=')
    const images = db.load('images')
    images[0].image.url = image
    db.save('images', images)
    reject()
    expect(report(image).reports.at(-1).images).toEqual([image])
    expect(db.load('images')).toHaveLength(1)
    reject()
    cs('POST /admin/orders/withdraw', { orderId, reason: '更换轮次' })
    start(orderId)
    expectErr(() => report(image), 400)
  })
})
