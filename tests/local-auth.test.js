import { describe, expect, it } from 'vitest'
import { localShop } from './local-helpers.js'

const account = { username: 'Buyer_01', password: 'test-pass1', confirmPassword: 'test-pass1' }
const owner = { ...account, name: '店主' }
const renew = { newPassword: 'test-pass2', confirmPassword: 'test-pass2' }
const post = (api, path, body = {}, headers) => api.request(path, { method: 'POST', body, headers })
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/ip8AAAAASUVORK5CYII='

describe('本机账号、权限及持久化', () => {
  it('初始数据、强制同源、访客权限和禁用的演示接口', async () => {
    const shop = await localShop()
    try {
      const guest = shop.client()
      const db = shop.db
      expect(db.load('goods')).toHaveLength(72)
      for (const key of ['staff','users','orders','partners','images']) expect(db.load(key)).toEqual([])
      expect(await guest.get('/auth/me')).toBeNull()
      expect((await guest.get('/goods/detail', { id: 'secret-01' })).options.length).toBeGreaterThan(0)
      expect((await guest.request('/orders/list?userId=10001')).code).toBe(401)
      expect((await post(guest, '/orders/create', { userId: '10001' })).code).toBe(401)
      for (const path of ['/dev/reset','/admin/dev/reset','/orders/pay','/admin/cards/generate']) {
        expect((await post(guest, path)).code).toBe(404)
      }
      for (const origin of ['https://example.org', null]) {
        expect((await post(guest, '/admin/setup', owner, { Origin: origin })).code).toBe(403)
      }
      expect((await guest.get('/admin/setup')).required).toBe(true)
      const result = await post(guest, '/admin/setup', owner)
      expect(result.code).toBe(0)
      expect(result.headers.get('set-cookie')).toMatch(/shop_staff=.*HttpOnly; SameSite=Strict; Max-Age=604800/)
      expect((await post(guest, '/admin/setup', owner)).code).toBe(409)
      expect((await guest.get('/admin/settings')).storageChars).toBeGreaterThan(0)
      expect((await post(guest, '/admin/staff/status', { id: result.data.id, status: 'disabled' })).code).toBe(400)
      for (const file of ['/server/schema.sql','/shop.sqlite','/.git/config','/uploads/x.png','/backups/']) {
        expect((await fetch(shop.origin + file)).status).toBe(404)
      }
    } finally { await shop.close() }
  }, 30000)

  it('同一浏览器双身份，恢复码一次有效，改密、重启和头像的持久化', async () => {
    const shop = await localShop()
    try {
      const a = shop.client(), other = shop.client()
      await a.post('/admin/setup', owner)
      const result = await post(a, '/auth/register', account)
      expect(result.headers.get('set-cookie')).toMatch(/shop_buyer=.*HttpOnly; SameSite=Strict/)
      const buyer = result.data
      expect(buyer.recoveryCode).toMatch(/^[0-9a-f]{32}$/)
      expect((await a.get('/admin/me')).role).toBe('admin')
      expect((await a.get('/auth/me')).id).toBe(buyer.id)
      expect((await post(other, '/auth/register', { ...account, username: 'BUYER_01' })).code).toBe(409)
      expect((await other.post('/auth/login', { ...account, username: 'BUYER_01' })).id).toBe(buyer.id)
      const profile = await a.post('/user/profile', { nickname: '访客甲', username: 'bad', id: '10001', avatar: png })
      expect(profile.id).toBe(buyer.id)
      expect(profile.username).toBe('buyer_01')
      expect(profile.avatar).toMatch(/^\/api\/files\//)
      await a.post('/admin/goods/sort', { id: 'secret-01', sort: 777 })
      await shop.restart()
      expect((await a.get('/user/profile')).nickname).toBe('访客甲')
      expect((await other.file(profile.avatar)).status).toBe(200)
      expect((await a.get('/admin/goods/detail', { id: 'secret-01' })).sort).toBe(777)
      const code = (await a.post('/auth/recovery-code', account)).recoveryCode
      expect(code).not.toBe(buyer.recoveryCode)
      const recovery = { username: account.username, ...renew, recoveryCode: code }
      expect((await post(other, '/auth/recover', { ...recovery, recoveryCode: buyer.recoveryCode })).code).toBe(400)
      const replacement = await other.post('/auth/recover', recovery)
      expect(replacement.recoveryCode).not.toBe(code)
      expect((await post(other, '/auth/recover', recovery)).code).toBe(400)
      expect(await a.get('/auth/me')).toBeNull()
      expect(await other.get('/auth/me')).toBeNull()
      for (const client of [a, other]) await client.post('/auth/login', { username: account.username, password: renew.newPassword })
      await a.post('/auth/password', { oldPassword: renew.newPassword, newPassword: 'new-test', confirmPassword: 'new-test' })
      expect((await a.get('/auth/me')).id).toBe(buyer.id)
      expect(await other.get('/auth/me')).toBeNull()
      await a.post('/auth/logout')
      expect((await a.get('/admin/me')).role).toBe('admin')
      expect(await a.get('/auth/me')).toBeNull()
      const stored = JSON.stringify(['users','staff','sessions','audit_logs'].flatMap(t => shop.db.sql.prepare('SELECT * FROM ' + t).all()))
      for (const secret of [account.password, renew.newPassword, 'new-test', buyer.recoveryCode, code, replacement.recoveryCode]) {
        expect(stored).not.toContain(secret)
      }
      expect(stored).toContain('scrypt-v1')
    } finally { await shop.close() }
  }, 30000)

  it('客服改价、图片、打手建档和开通账号跨重启可见，禁购不影响浏览', async () => {
    const shop = await localShop()
    try {
      const admin = shop.client(), cs = shop.client(), buyer = shop.client(), player = shop.client()
      await admin.post('/admin/setup', owner)
      const login = { username: 'service', name: '客服', role: 'cs', password: 'test-pass1' }
      await admin.post('/admin/staff/save', login)
      await cs.post('/admin/login', login)
      await cs.post('/admin/me/password', { oldPassword: login.password, newPassword: renew.newPassword })
      const goods = await cs.get('/admin/goods/detail', { id: 'secret-01' })
      const image = { url: png, w: 1, h: 1 }
      goods.options[0].price = 5555
      await cs.post('/admin/goods/save', { ...goods, image, images: [image] })
      await admin.post('/admin/banners/save', { title: '店铺活动', image })
      const { id } = await cs.post('/admin/staff/booster', {
        name: '待开通', rank: '技术S', games: ['df-secret'], avatar: png, online: true,
      })
      const card = async () => (await buyer.get('/boosters')).find(p => p.id === id)
      expect((await card()).status).toBe('offline')
      const { username, hasLogin } = (await admin.get('/admin/staff/list')).find(s => s.id === id)
      expect(hasLogin).toBe(false)
      await admin.post('/admin/staff/reset-password', { id, password: login.password })
      await player.post('/admin/login', { username, password: login.password })
      await player.post('/admin/me/password', { oldPassword: login.password, newPassword: renew.newPassword })
      await player.post('/admin/me/profile', { name: '已开通', bio: '自我介绍', rank: 'PRO', online: true })
      const user = await buyer.post('/auth/register', account)
      await admin.post('/admin/users/status', { id: user.id, status: 'disabled' })
      await shop.restart()
      const offer = await buyer.get('/goods/detail', { id: goods.id })
      expect(offer.options[0].price).toBe(5555)
      expect(offer.boosters[0]).toMatchObject({ name: '已开通', rank: 'PRO' })
      expect(await card()).toMatchObject({ status: 'available', bio: '自我介绍' })
      for (const url of [offer.image.url, offer.images[0], (await card()).avatar]) {
        expect(url).toMatch(/^\/api\/files\//)
        expect((await buyer.file(url)).status).toBe(200)
      }
      const banners = await admin.get('/admin/banners')
      expect(banners.find(b => b.title === '店铺活动').image.url).toMatch(/^\/api\/files\//)
      expect((await post(buyer, '/user/profile', { avatar: offer.images[0] })).code).toBe(400)
      const order = { goodsId: goods.id, optionId: goods.options[0].id, contactType: 'wechat', contact: 'abc', gameId: 'xyz', teamCode: '123' }
      expect((await post(buyer, '/orders/create', order)).code).toBe(403)
      await admin.post('/admin/users/status', { id: user.id, status: 'active' })
      expect((await buyer.post('/orders/create', order)).amount).toBe(5555)
    } finally { await shop.close() }
  }, 60000)

  it('临时密码、离职、转岗和重置密码都受服务端控制', async () => {
    const shop = await localShop()
    try {
      const admin = shop.client(), cs = shop.client(), old = shop.client()
      await admin.post('/admin/setup', owner)
      const fields = { username: 'service', name: '客服', role: 'cs', password: 'test-pass1' }
      const { id } = await admin.post('/admin/staff/save', fields)
      for (const client of [old, cs]) expect((await client.post('/admin/login', fields)).mustChangePassword).toBe(true)
      expect((await cs.request('/admin/orders/list')).code).toBe(403)
      await cs.post('/admin/me/password', { oldPassword: fields.password, newPassword: renew.newPassword })
      expect((await old.request('/admin/me')).code).toBe(401)
      expect((await cs.get('/admin/orders/list')).total).toBe(0)
      expect((await post(cs, '/admin/staff/save', fields)).code).toBe(403)
      expect((await post(cs, '/admin/staff/reset-password', { id, password: fields.password })).code).toBe(403)
      await admin.post('/admin/staff/reset-password', { id, password: 'test-pass3' })
      expect((await cs.request('/admin/me')).code).toBe(401)
      const login = () => cs.post('/admin/login', { username: fields.username, password: 'test-pass3' })
      expect((await login()).mustChangePassword).toBe(true)
      await admin.post('/admin/staff/save', { ...fields, id, role: 'booster', games: ['df-secret'] })
      expect((await cs.request('/admin/me')).code).toBe(401)
      expect((await login()).role).toBe('booster')
      await admin.post('/admin/staff/status', { id, status: 'disabled' })
      expect((await cs.request('/admin/me')).code).toBe(401)
      expect((await post(cs, '/admin/login', { username: 'service', password: 'test-pass3' })).code).toBe(403)
      for (let i = 0; i < 6; i++) expect((await post(cs, '/auth/login', fields)).code).toBe(400)
      expect((await post(cs, '/auth/login', fields)).code).toBe(429)
    } finally { await shop.close() }
  }, 30000)
})
