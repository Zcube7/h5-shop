import { randomUUID } from 'node:crypto'
import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, expect, it } from 'vitest'
import { servicePrice } from '../src/constants/vip.js'
import { migratePeople } from '../server/people-v4.mjs'
import { legacyDatabase, sampleV3 } from './fixtures/legacy-db.js'
import { localShop } from './local-helpers.js'

let shop
afterEach(async () => { await shop?.close(); shop = null })
const credentials = username => ({ username, password: 'shop-test1', confirmPassword: 'shop-test1' })
const setup = async () => {
  shop = await localShop()
  const admin = shop.client()
  await admin.post('/admin/setup', { ...credentials('owner'), name: '店主' })
  return admin
}
const post = (client, path, body) => client.request(path, { method: 'POST', body, headers: { 'Idempotency-Key': randomUUID() } })
const save = '/admin/customers/save'
const issue = '/admin/customers/activation'
const register = '/auth/register'
const create = '/admin/orders/create'
const card = { kookName: '同名顾客', kookId: '512345678901234567', vipFloor: 3, kookTag: 'VIP3' }

async function orderFor(client, identity) {
  const quote = await client.get('/admin/assisted/quote', { goodsId: 'top-02', userId: identity.userId })
  const { price } = servicePrice(quote.options.find(o => o.id === 'p11'))
  return post(client, create, {
    goodsId: 'top-02', optionId: 'p11', expectedAmount: price, form: ['PC 国服'], gameId: 'game', teamCode: 'test',
    quantity: 1, ...identity,
  })
}

it('同名顾客须明确选择，改昵称不改编号，已产生订单禁止拆分或转移', async () => {
  const admin = await setup()
  const c = await admin.post(save, card)
  const d = await admin.post(save, { ...card, kookId: '67329', vipFloor: 0 })
  expect(c.userId).not.toBe(d.userId)
  expect((await admin.get('/admin/assisted/customers', { keyword: card.kookName })).total).toBe(2)
  expect((await admin.get('/admin/users/list', { keyword: card.kookId })).list.map(r => r.id)).toEqual([c.userId])
  expect((await post(admin, create, { kookName: card.kookName })).code).toBe(409)
  expect((await post(admin, create, { customerId: c.id, userId: d.userId })).code).toBe(409)
  expect((await post(admin, create, { userId: d.userId, kookId: c.kookId })).code).toBe(409)
  const order = await orderFor(admin, { userId: c.userId, kookId: c.kookId })
  expect(order.code).toBe(0)
  const registered = await shop.client().post(register, credentials('visitor'))
  expect((await post(admin, '/admin/customers/link', { id: c.id, userId: registered.id, fromUserId: c.userId, updatedAt: c.updatedAt })).code).toBe(409)
  expect((await post(admin, '/admin/customers/delete', c)).code).toBe(409)
  await admin.post(save, { ...c, kookName: '后来改名' })
  expect((await post(admin, save, { ...c, kookId: '987' })).code).toBe(409)
  expect((await admin.get('/admin/assisted/customers', { keyword: c.userId })).list[0].kookName).toBe('后来改名')
  expect(shop.db.load('orders')[0].userId).toBe(c.userId)
  // 纯商城注册顾客也可以选中开单，无须复制一份顾客。
  expect((await orderFor(admin, { userId: registered.id, customerId: null, kookId: '' })).code).toBe(0)
  expect(shop.db.load('customers')).toHaveLength(2)
})

it('管理员核对后签发，原顾客注册保留订单、保底和消费，开通码只可使用一次', async () => {
  const admin = await setup()
  const c = await admin.post(save, card)
  const order = await orderFor(admin, { customerId: c.id, userId: c.userId })
  expect(order.code).toBe(0)
  // 模拟一笔已有消费，保留真实开单和查询路径。
  shop.db.transaction(() => {
    const [existing] = shop.db.load('orders')
    shop.db.save('orders', [{ ...existing, status: 'completed', firstStartedAt: Date.now(), completedAt: Date.now() }])
  })
  const request = { id: c.userId, kookId: c.kookId }
  const guest = shop.client()
  expect((await post(guest, issue, request)).code).toBe(401)
  const cs = shop.client()
  await admin.post('/admin/staff/save', { role: 'cs', name: '客服', ...credentials('support') })
  await cs.post('/admin/login', credentials('support'))
  await cs.post('/admin/me/password', { oldPassword: 'shop-test1', newPassword: 'change-pass9' })
  expect((await post(cs, issue, request)).code).toBe(403)
  expect((await post(admin, issue, { ...request, kookId: '654' })).code).toBe(409)
  const { code } = await admin.post(issue, request)
  const user = credentials('returning')
  expect(JSON.stringify(shop.db.sql.prepare('SELECT * FROM customer_activations').all())).not.toContain(code)
  expect(JSON.stringify(shop.db.sql.prepare('SELECT * FROM audit_logs').all())).not.toContain(code)
  expect((await post(guest, register, { ...user, returning: true, activationCode: '' })).code).toBe(409)
  expect((await post(guest, register, { ...user, activationCode: 'bad' })).code).toBe(409)
  // 用户名、昵称和自报编号均不能取代开通码。
  const other = await shop.client().post(register, { ...credentials(c.kookName), userId: c.userId, kookId: c.kookId })
  expect(other.id).not.toBe(c.userId)
  const before = await admin.get('/admin/users/detail', { id: c.userId })
  expect(before.summary.spent).toBeGreaterThan(0)
  const activated = await guest.post(register, { ...user, activationCode: code })
  expect(activated).toMatchObject({ id: c.userId, username: user.username, nickname: card.kookName })
  expect(activated.recoveryCode).toHaveLength(32)
  expect((await guest.get('/orders/detail', { id: order.data.id })).id).toBe(order.data.id)
  expect((await guest.get('/user/profile')).vip).toMatchObject({ level: 3, floor: 3 })
  const after = await admin.get('/admin/users/detail', { id: c.userId })
  expect(after).toMatchObject({ managed: false, summary: before.summary, vip: before.vip, joinedAt: before.joinedAt })
  expect((await post(guest, register, { ...credentials('repeat'), activationCode: code })).code).toBe(409)
  expect((await post(admin, issue, request)).code).toBe(409)
  await shop.restart()
  expect((await shop.client().post('/auth/login', user)).id).toBe(c.userId)
  expect(shop.db.load('users')).toHaveLength(2)
  expect((await admin.get('/admin/users/list', { kind: 'managed' })).total).toBe(0)
})

it('开通码过期、重发、换绑再绑回后均失效，空档案清理后不复用编号', async () => {
  const admin = await setup()
  const guest = shop.client()
  const c = await admin.post(save, card)
  const request = { id: c.userId, kookId: c.kookId }
  const expired = await admin.post(issue, request)
  shop.db.sql.prepare('UPDATE customer_activations SET expires=0').run()
  const tryCode = activationCode => post(guest, register, { ...credentials('tester'), activationCode })
  expect((await tryCode(expired.code)).code).toBe(409)
  const first = await admin.post(issue, request)
  const second = await admin.post(issue, request)
  expect((await tryCode(first.code)).code).toBe(409)
  const changed = await admin.post(save, { ...c, kookId: '654' })
  const latest = await admin.post(save, { ...changed, kookId: c.kookId })
  expect((await post(admin, '/admin/customers/delete', c)).code).toBe(409)
  expect((await tryCode(second.code)).code).toBe(409)
  await admin.post('/admin/customers/delete', latest)
  const next = await admin.post(save, card)
  expect(next.userId).not.toBe(c.userId)
  expect(next.id).not.toBe(c.id)
  expect(shop.db.load('users')).toHaveLength(1)
})

it('旧页面不能合并变更过的档案，长 KOOK 昵称开通后可维护商城资料', async () => {
  const admin = await setup()
  const guest = shop.client()
  const original = await admin.post(save, card)
  const other = await shop.client().post(register, credentials('another'))
  const kookName = '超过十二个字的历史老顾客昵称'
  const latest = await admin.post(save, { ...original, kookName })
  const link = { id: original.id, fromUserId: original.userId, userId: other.id, updatedAt: original.updatedAt }
  expect((await post(admin, '/admin/customers/link', link)).code).toBe(409)
  const { code } = await admin.post(issue, { id: latest.userId, kookId: latest.kookId })
  const user = await guest.post(register, { ...credentials('Moon123'), activationCode: code })
  expect(user.nickname).toBe('Moon123')
  await guest.post('/user/profile', { nickname: user.nickname, bio: 'test' })
  const found = await admin.get('/admin/assisted/customers', { keyword: 'moon123' })
  expect(found.list).toMatchObject([{ kookName, userId: user.id }])
  expect((await post(admin, create, { kookName: user.nickname })).code).toBe(409)
})

it.each([false, true])('v10 升级保留订单与已有身份，只为未关联档案建号，重启不重复，缺少早期分支的表 %s', async incomplete => {
  shop = await localShop({ prepare(root) {
    legacyDatabase(root, 3, sampleV3)
    const sql = new DatabaseSync(join(root, 'shop.sqlite'))
    try {
      sql.exec('PRAGMA foreign_keys=OFF')
      migratePeople(sql)
      const run = name => sql.exec(readFileSync(new URL('../server/' + name + '.sql', import.meta.url), 'utf8'))
      for (const name of ['roster-v5', 'roster-v6', 'order-v7', 'kook-welcome-v8', 'kook-role-v9', 'kook-stats-v10']) run(name)
      if (incomplete) sql.exec('DROP TABLE kook_role_tasks; DROP TABLE kook_invite_members')
      sql.exec(`INSERT INTO customer_roster(id,kook_name,kook_id,vip_floor,user_id,created_at,updated_at,source)
        VALUES(203,'老会员','7654321',4,'20001',1,1,'旧名单'), (204,'未注册',NULL,3,NULL,2,2,'旧名单');
        UPDATE users SET vip_floor=4 WHERE id='20001';
        PRAGMA user_version=10`)
    } finally { sql.close() }
  } })
  expect(readdirSync(join(shop.root, 'backups')).some(x => x.startsWith('upgrade-'))).toBe(true)
  expect(shop.db.load('customers')).toMatchObject([
    { id: 203, kookId: '7654321', userId: '20001', vipFloor: 4, source: '旧名单' },
    { id: 204, kookId: '', userId: '20003', vipFloor: 3, source: '旧名单' },
  ])
  const users = shop.db.load('users')
  expect(users).toHaveLength(3)
  expect(users[0]).toMatchObject({ nickname: '买家甲', familyIds: ['b1', 'b2'], vipFloor: 4 })
  expect(users[2]).toMatchObject({ managed: true, vipFloor: 3, joinedAt: 2 })
  expect(shop.db.load('orders').filter(o => o.userId === '20001')).toHaveLength(2)
  expect(shop.db.sql.prepare('SELECT count(*) n FROM kook_order_sources').get().n).toBe(4)
  expect(shop.db.sql.prepare('PRAGMA foreign_key_check').all()).toEqual([])
  await shop.restart()
  expect(shop.db.load('users')).toEqual(users)
})
