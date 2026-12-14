import { Readable } from 'node:stream'
import { describe, expect, it } from 'vitest'
import { createSharedApi } from '../scripts/dev-shared.mjs'
import { demoAccount } from '../src/constants/staff.js'
import { buildDemoData } from '../src/mock/demo.js'

// 直接走 HTTP 中间件，不占用开发者正在使用的端口。
function instance() {
  const api = createSharedApi({ buildData: buildDemoData })
  async function call(path, token, data, extra = {}) {
    const req = Readable.from(data ? [Buffer.from(JSON.stringify(data))] : [])
    req.method = data ? 'POST' : 'GET'
    req.url = '/api' + path
    req.headers = {
      host: '127.0.0.1:4196', origin: 'http://127.0.0.1:4196', 'content-type': 'application/json',
      ...(token && { authorization: 'Bearer ' + token }), ...extra,
    }
    let result
    await api(req, {
      writeHead(status, headers) { result = { status, headers } },
      end(text) { result.body = JSON.parse(text) },
    }, () => { throw new Error('API 请求不应交给静态页面') })
    return result
  }
  async function login(username) {
    const { password } = demoAccount(username)
    const result = await call('/admin/login', null, { username, password })
    expect(result.status).toBe(200)
    expect(result.headers['Cache-Control']).toBe('no-store')
    return result.body.data
  }
  return { call, login }
}

describe('本机共享联调', () => {
  it('两个独立登录共享邀请和报名，解绑后只清除未派单的组队报名', async () => {
    const { call, login } = instance()
    const a = await login('dashou1')
    const b = await login('dashou2')
    const partner = '/admin/booster/partner'
    const hall = '/admin/booster/hall'
    await call(partner + '/invite', a.token, { boosterId: b.id })
    expect((await call(partner, b.token)).body.data.incoming[0].id).toBe(a.id)
    await call(partner + '/respond', b.token, { boosterId: a.id, accept: true })
    const { orders } = (await call(hall, a.token)).body.data
    const order = orders.find((o) => !o.blocked && !o.pairBlocked)
    expect(order).toBeDefined()
    expect((await call(hall + '/apply', a.token, { orderId: order.id, mode: 'pair', partnerId: b.id })).status).toBe(200)
    const check = async () => (await call(hall + '?orderId=' + order.id, b.token)).body.data.orders[0]
    expect(await check()).toMatchObject({ mine: 'pair', count: order.count + 2 })
    await call(partner + '/unbind', b.token, { boosterId: a.id })
    expect(await check()).toMatchObject({ mine: '', count: order.count })
    expect((await call(partner, a.token)).body.data.partner).toBeNull()
  })

  it('仅依据当前进程签发的 Bearer 令牌验证身份，不能冒充其他员工或买家', async () => {
    const { call, login } = instance()
    const { token } = await login('dashou1')
    expect((await call('/admin/me?role=admin&userId=s1', token)).body.data.role).toBe('booster')
    expect((await call('/admin/settings?role=admin', token)).status).toBe(403)
    expect((await call('/admin/booster/partner/invite', null, { token, role: 'booster', userId: 's4' })).status).toBe(401)
    expect((await call('/user/profile?userId=10002')).body.data.id).toBe('10001')
    expect((await instance().call('/admin/me', token)).status).toBe(401)
  })

  it('拒绝跨源、其他主机、重置数据和非 JSON 请求', async () => {
    const { call, login } = instance()
    const { token } = await login('admin')
    for (const extra of [{ origin: 'http://127.0.0.1:4194' }, { origin: 'null' }, { host: 'example.com' }, { 'sec-fetch-site': 'cross-site' }]) {
      expect((await call('/admin/me', token, null, extra)).status).toBe(403)
    }
    for (const path of ['/dev/reset', '/admin/dev/reset']) expect((await call(path, token, {})).status).toBe(403)
    expect((await call('/admin/logout', token, {}, { 'content-type': 'text/plain' })).status).toBe(415)
    expect((await call('/admin/me', token)).status).toBe(200)
  })
})
