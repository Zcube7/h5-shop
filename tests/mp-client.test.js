// 小程序的接口层（mp/src/api/core.js）连真实后端：自动登录、令牌失效后悄悄重新登录、绑定、解绑和退出。
import { randomUUID } from 'node:crypto'
import { expect, it } from 'vitest'
import { ApiError, createClient } from '../mp/src/api/core.js'
import { fakeWechat, localShop } from './local-helpers.js'

// 用 fetch 顶替 wx.request：GET 的 data 拼进查询串，返回 { statusCode, data }。code 相当于这台手机 wx.login 拿到的登录码。
function device(shop, code) {
  const d = { calls: [], states: [], saved: '', offline: false }
  d.client = createClient({
    base: shop.origin,
    request: async ({ url, method, data, header }) => {
      d.calls.push(method + ' ' + new URL(url).pathname.slice(4))
      if (d.offline) throw new Error('request:fail')
      const query = method === 'GET' && data ? '?' + new URLSearchParams(data) : ''
      const res = await fetch(url + query, { method, headers: header, body: method === 'POST' ? JSON.stringify(data) : undefined })
      return { statusCode: res.status, data: await res.json() }
    },
    getCode: async () => code,
    storage: { get: () => d.saved, set: (token) => { d.saved = token } },
    onState: (state) => d.states.push(state),
  })
  d.logins = () => d.calls.filter((c) => c === 'POST /mp/login').length
  return d
}

const failure = (promise) => promise.then(() => null, (error) => error)

it('接口层自动登录并在令牌失效后悄悄重登；绑定、解绑、退出后状态同步更新', async () => {
  const shop = await localShop({ wechat: fakeWechat() })
  try {
    const admin = shop.client()
    const ownerPassword = randomUUID()
    await admin.post('/admin/setup', { username: 'owner', name: '店主', password: ownerPassword, confirmPassword: ownerPassword })
    const temp = randomUUID()
    const { id } = await admin.post('/admin/staff/save', { username: 'player_a', name: '小林', role: 'booster', password: temp, games: ['df-top'] })
    await admin.post('/admin/mp/settings', { booster: true })

    // 还没登录就同时发三个请求：只登录一次；没绑定时重登一次后仍是 401，不会反复登录。
    const phone = device(shop, 'phone')
    const errors = await Promise.all([1, 2, 3].map(() => failure(phone.client.get('/admin/me'))))
    for (const error of errors) expect(error).toMatchObject({ code: 401, message: '请先登录' })
    expect(errors[0]).toBeInstanceOf(ApiError)
    expect(phone.logins()).toBe(2)
    expect(phone.saved).toMatch(/^mp\.[0-9a-f]{64}$/)
    expect(phone.states.at(-1)).toEqual({ open: { buyer: false, booster: true }, bound: { buyer: false, staff: false }, buyer: null, staff: null })

    // 绑定：密码错不改变状态；成功后状态里带上打手身份，不含令牌。
    const seen = phone.states.length
    expect(await failure(phone.client.bindStaff('player_a', 'wrong-password'))).toMatchObject({ code: 400, message: '账号或验证信息错误' })
    expect(phone.states).toHaveLength(seen)
    const bound = await phone.client.bindStaff('player_a', temp)
    expect(bound).toEqual({ open: { buyer: false, booster: true }, bound: { buyer: false, staff: true }, buyer: null, staff: { id, name: '小林', mustChangePassword: true } })
    expect(phone.states.at(-1)).toEqual(bound)
    expect(await failure(phone.client.get('/admin/booster/workbench'))).toMatchObject({ code: 403, message: '请先修改临时密码' })
    await phone.client.post('/admin/me/password', { oldPassword: temp, newPassword: randomUUID() })
    expect((await phone.client.get('/admin/booster/workbench')).me.name).toBe('小林')
    expect((await phone.client.get('/admin/booster/orders', { month: '2026-12' })).month).toBe('2026-12')
    expect((await phone.client.post('/admin/me/status', { shift: 'on' })).online).toBe(true)

    // 令牌在服务端失效：下一次请求自动重新登录后照常返回。
    const before = phone.logins()
    const old = phone.saved
    shop.db.sql.prepare('UPDATE wechat_sessions SET expires=0').run()
    expect((await phone.client.get('/admin/me')).id).toBe(id)
    expect(phone.logins()).toBe(before + 1)
    expect(phone.saved).not.toBe(old)
    expect(phone.states.at(-1).staff).toEqual({ id, name: '小林', mustChangePassword: false })

    // 重新打开小程序：沿用存下的令牌，不用再登录。
    const reopened = device(shop, 'phone')
    reopened.saved = phone.saved
    reopened.client = createClient({
      base: shop.origin, getCode: async () => 'phone', storage: { get: () => reopened.saved, set: (token) => { reopened.saved = token } },
      request: async ({ url, method, header }) => {
        reopened.calls.push(method + ' ' + new URL(url).pathname.slice(4))
        const res = await fetch(url, { method, headers: header })
        return { statusCode: res.status, data: await res.json() }
      },
    })
    expect((await reopened.client.get('/admin/me')).id).toBe(id)
    expect(reopened.calls).toEqual(['GET /admin/me'])
    expect(reopened.client.authHeader()).toEqual({ Authorization: 'Bearer ' + phone.saved })

    // 断网和服务端返回的不是约定格式时，给出能看懂的提示。
    phone.offline = true
    expect(await failure(phone.client.get('/admin/me'))).toMatchObject({ code: 0, message: '网络不太好，请稍后再试' })
    phone.offline = false

    // 解绑后立即失去打手权限；退出后令牌作废、本地清空。
    expect(await phone.client.unbind('staff')).toMatchObject({ bound: { staff: false }, staff: null })
    expect(await failure(phone.client.get('/admin/me'))).toMatchObject({ code: 401 })
    const token = phone.saved
    await phone.client.logout()
    expect(phone.saved).toBe('')
    expect(phone.states.at(-1)).toBeNull()
    expect(phone.client.authHeader()).toEqual({})
    const res = await fetch(shop.origin + '/api/mp/unbind', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token }, body: '{"realm":"staff"}' })
    expect((await res.json()).code).toBe(401)
  } finally { await shop.close() }
}, 30000)
