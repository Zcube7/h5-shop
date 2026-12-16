import { randomUUID } from 'node:crypto'
import { mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { hashPassword } from '../server/auth.mjs'
import { SCHEMA_VERSION } from '../server/database.mjs'
import { DEFAULT_SETTINGS } from '../src/mock/seed.js'
import { localShop } from './local-helpers.js'

const audit = '/admin/audit'
const unlock = audit + '/unlock'
const post = (api, path, body) => api.request(path, { method: 'POST', body })
const selection = ({ realm, username, version }) => ({ realm, username, version })
const findLimit = (data, realm, username) => data.limits.find(l => l.realm === realm && l.username === username)
const login = (username) => {
  const password = randomUUID()
  return { username, password, confirmPassword: password }
}

describe('本机管理员日志与登录限制', () => {
  let shop, admin, now
  beforeEach(async () => {
    // 只拨动业务时钟，让网络请求与 SQLite 使用正常定时器。
    now = Date.now()
    vi.spyOn(Date, 'now').mockImplementation(() => now)
    shop = await localShop()
    admin = shop.client()
    await admin.post('/admin/setup', { ...login('auditadmin'), name: '店主' })
  }, 30000)

  afterEach(async () => {
    try { await shop?.close() } finally { vi.restoreAllMocks() }
  })

  it('仅管理员能查日志和解限，支持分类、结果、账号、分页与时间筛选，日志不保存敏感值', async () => {
    const guest = shop.client()
    const buyer = shop.client()
    const account = login('buyer_a')
    const registration = await post(buyer, '/auth/register', account)
    expect(registration.code).toBe(0)
    const token = registration.headers.get('set-cookie').split(';')[0].split('=')[1]
    const wrong = randomUUID()
    const next = randomUUID()
    const unknownName = randomUUID().replaceAll('-', '').slice(0, 16)
    const secrets = [account.password, token, registration.data.recoveryCode, wrong, next, unknownName]
    // 同一浏览器已登录管理员，再尝试未知账号时不能误记为原会话的管理员。
    const guestFailure = await post(admin, '/admin/login', { username: unknownName, password: wrong })
    expect(guestFailure.code).toBe(400)
    expect(guestFailure.message).toBe('账号或验证信息错误')
    const unknown = await admin.get(audit, { category: 'auth', result: 'failed' })
    expect(unknown.list).toMatchObject([{ actor: '访客', role: 'guest', username: '', reason: '员工账号不存在' }])
    expect(unknown.limits).toEqual([])
    const refused = await post(admin, unlock, { realm: 'staff', username: unknownName, version: unknown.list[0].id })
    expect(refused.code).toBe(409)
    expect((await post(guest, '/auth/login', { username: account.username, password: wrong })).code).toBe(400)
    const limit = findLimit(await admin.get(audit), 'buyer', account.username)
    expect(limit).toMatchObject({ failures: 1, lockedUntil: null })
    for (const api of [guest, buyer]) {
      expect((await api.request(audit)).code).toBe(401)
      expect((await post(api, unlock, selection(limit))).code).toBe(401)
    }
    for (const role of ['cs', 'booster']) {
      const api = shop.client()
      const employee = login('audit_' + role)
      secrets.push(employee.password)
      await admin.post('/admin/staff/save', { ...employee, name: role, role, games: ['df-secret'] })
      await api.post('/admin/login', employee)
      const change = { oldPassword: wrong, newPassword: next }
      if (role === 'cs') expect((await post(api, '/admin/me/password', change)).code).toBe(400)
      await api.post('/admin/me/password', { ...change, oldPassword: employee.password })
      expect((await api.request(audit)).code).toBe(403)
      expect((await post(api, unlock, selection(limit))).code).toBe(403)
      if (role === 'cs') {
        expect((await post(api, '/admin/me/password', change)).code).toBe(400)
        const bad = await post(guest, '/admin/login', { username: employee.username, password: wrong })
        expect(bad.code).toBe(400)
        expect(bad.message).toBe(guestFailure.message)
      }
    }
    const failed = await admin.get(audit, { category: 'auth', result: 'failed', keyword: 'audit_cs' })
    expect(failed.total).toBe(4)
    expect(failed.list.every(e => e.username === 'audit_cs' && e.role === 'cs')).toBe(true)
    expect(failed.list.find(e => e.action === 'POST ' + unlock).outcome).toBe(403)
    const changes = failed.list.filter(e => e.action === 'POST /admin/me/password')
    expect(changes.some(e => /临时密码/.test(e.reason))).toBe(true)
    expect(changes.some(e => /原密码/.test(e.reason))).toBe(true)
    expect(failed.list.find(e => e.action === 'POST /admin/login')).toMatchObject({ outcome: 400, reason: '员工登录密码错误' })
    expect(findLimit(await admin.get(audit), 'buyer', account.username)).toEqual(limit)
    expect((await admin.get(audit, { keyword: unknownName })).total).toBe(0)

    const info = { contact: randomUUID(), gameId: randomUUID(), teamCode: randomUUID(), remark: randomUUID() }
    await buyer.post('/orders/create', { goodsId: 'top-01', optionId: 'p04', contactType: 'qq', ...info })
    secrets.push(...Object.values(info))
    now += 1000
    const from = now
    for (const id of ['top-01', 'top-02', 'top-03']) {
      await admin.post('/admin/goods/sort', { id, sort: 78 })
      now += 1000
    }
    const query = { category: 'operation', result: 'success', from, to: from + 2000, size: 1 }
    const [first, second] = await Promise.all([1, 2].map(page => admin.get(audit, { ...query, page })))
    expect(first).toMatchObject({ page: 1, size: 1, total: 2, serverNow: now })
    expect(second).toMatchObject({ page: 2, size: 1, total: 2 })
    expect(first.list[0]).toMatchObject({ action: 'POST /admin/goods/sort', username: 'auditadmin', target: 'top-02', outcome: 200 })
    expect(second.list[0]).toMatchObject({ target: 'top-01', at: from, role: 'admin' })
    expect(first.list[0].label).toMatch(/[\u4e00-\u9fff]/)
    const stored = JSON.stringify([
      shop.db.sql.prepare('SELECT * FROM audit_logs').all(),
      shop.db.sql.prepare('SELECT * FROM auth_failures').all(),
      await admin.get(audit, { size: 100 }),
    ])
    for (const secret of secrets) expect(stored.includes(secret)).toBe(false)
    expect(stored).not.toContain('scrypt-v1')
  }, 60000)

  it('同名员工、买家和找回密码独立计次，解限只清指定记录，保留日志、密码与停用状态', async () => {
    const guest = shop.client()
    const username = 'same_user'
    const staff = login(username)
    const { id } = await admin.post('/admin/staff/save', { ...staff, name: '客服', role: 'cs' })
    await shop.client().post('/auth/register', login(username))
    const bad = { username: username.toUpperCase(), password: randomUUID() }
    const recoveryCode = randomUUID().replaceAll('-', '')
    expect((await post(guest, '/auth/recover', { username, recoveryCode })).code).toBe(400)
    expect((await post(guest, '/auth/login', bad)).code).toBe(400)
    expect((await post(guest, '/admin/login', bad)).code).toBe(400)
    const initial = await admin.get(audit)
    expect(initial.threshold).toBe(6)
    const stale = selection(findLimit(initial, 'staff', username))
    for (let i = 1; i < initial.threshold; i++) {
      expect((await post(guest, '/admin/login', bad)).code).toBe(400)
    }
    await shop.restart()
    expect((await post(guest, '/admin/login', staff)).code).toBe(429)
    const limited = await admin.get(audit, { category: 'auth', result: 'limited' })
    expect(limited.total).toBe(1)
    expect(limited.list[0]).toMatchObject({ username, outcome: 429 })
    const locked = findLimit(limited, 'staff', username)
    expect(locked).toMatchObject({ role: 'cs', limit: 6, failures: 6, lockedUntil: now + limited.windowMs })
    expect(Number.isInteger(locked.version)).toBe(true)
    expect((await post(admin, unlock, stale)).code).toBe(409)
    await admin.post('/admin/staff/status', { id, status: 'disabled' })
    const request = selection(locked)
    expect((await admin.post(unlock, request)).cleared).toBe(6)
    expect(shop.db.sql.prepare("SELECT count(*) AS n FROM auth_failures WHERE realm='staff' AND cleared=1").get().n).toBe(6)
    expect((await post(admin, unlock, request)).code).toBe(409)
    const after = await admin.get(audit, { size: 100 })
    expect(findLimit(after, 'staff', username)).toBeUndefined()
    for (const realm of ['buyer', 'recover']) {
      expect(findLimit(after, realm, username)).toMatchObject({ failures: 1, lockedUntil: null })
    }
    expect(after.list.some(e => e.id === limited.list[0].id && e.outcome === 429)).toBe(true)
    expect(after.list.some(e => e.action === 'POST ' + unlock && e.outcome === 200 && e.role === 'admin')).toBe(true)
    for (const table of ['audit_logs', 'auth_failures']) {
      expect(JSON.stringify(shop.db.sql.prepare('SELECT * FROM ' + table).all()).includes(recoveryCode)).toBe(false)
    }
    expect((await post(guest, '/admin/login', staff)).code).toBe(403)
    const disabled = await admin.get(audit, { keyword: username, result: 'failed' })
    expect(disabled.list[0]).toMatchObject({ username, reason: '员工账号已停用', outcome: 403 })
    expect(findLimit(disabled, 'staff', username)).toBeUndefined()
    await admin.post('/admin/staff/status', { id, status: 'active' })
    expect((await guest.post('/admin/login', staff)).mustChangePassword).toBe(true)
  }, 60000)

  it('买家改密连续输错原密码后登录也受限，窗口逐条过期并自动解除', async () => {
    const buyer = shop.client()
    const account = login('timer_user')
    await buyer.post('/auth/register', account)
    const newPassword = randomUUID()
    const body = { oldPassword: randomUUID(), newPassword, confirmPassword: newPassword }
    const first = now
    const { threshold, windowMs } = await admin.get(audit)
    expect(threshold).toBe(6)
    expect(windowMs).toBeGreaterThan(1000)
    for (let i = 0; i < threshold; i++) {
      if (i === 1) now += 1000
      expect((await post(buyer, '/auth/password', body)).code).toBe(400)
    }
    const read = async () => findLimit(await admin.get(audit), 'buyer', account.username)
    expect(await read()).toMatchObject({ failures: threshold, lockedUntil: first + windowMs, clearAt: now + windowMs })
    now = first + windowMs - 1
    expect((await post(shop.client(), '/auth/login', account)).code).toBe(429)
    now += 1
    expect(await read()).toMatchObject({ failures: threshold - 1, lockedUntil: null })
    now += 1000
    expect(await read()).toBeUndefined()
    expect((await shop.client().post('/auth/login', account)).username).toBe(account.username)
  }, 45000)

  it('解限只清账号级计数，全店保护仍按实际失败时间到期', async () => {
    const buyer = shop.client()
    const account = login('window_user')
    await buyer.post('/auth/register', account)
    // 临时库预填全店阈值之前的历史记录，只通过 HTTP 触发最后一次失败。
    const { sql } = shop.db
    const first = now - 1000
    shop.db.transaction(() => {
      const log = sql.prepare("INSERT INTO audit_logs(at,actor,action,outcome,reason) VALUES(?,'guest','POST /auth/login',400,'买家账号不存在')")
      const counter = sql.prepare("INSERT INTO auth_failures(audit_id,realm,subject,at) VALUES(?,'buyer',?,?)")
      for (let i = 0; i < 59; i++) counter.run(log.run(first).lastInsertRowid, 'unknown:' + i, first)
    })
    const guest = shop.client()
    expect((await post(guest, '/auth/login', { ...account, password: randomUUID() })).code).toBe(400)
    const state = await admin.get(audit)
    expect(state.globalUntil).toBe(first + state.windowMs)
    const item = findLimit(state, 'buyer', account.username)
    expect((await admin.post(unlock, selection(item))).cleared).toBe(1)
    expect(await admin.get(audit)).toMatchObject({ limits: [], globalUntil: state.globalUntil })
    expect((await post(guest, '/auth/login', account)).code).toBe(429)
    expect((await admin.get(audit, { result: 'limited' })).list[0].reason).toMatch(/全店/)
    now = state.globalUntil
    expect((await guest.post('/auth/login', account)).username).toBe(account.username)
  }, 30000)
})

describe('从 V1 数据库升级', () => {
  let shop
  afterEach(async () => { await shop?.close() })

  it('V1 日志升级只补结构，保留旧记录并标明历史失败原因缺失，重启不重复迁移', async () => {
    const password = randomUUID()
    const at = Date.now() - 60_000
    // 用 V1 的建表语句造一个真正的旧库：员工、占位打手档案和旧版六列日志。
    const prepare = (root) => {
      mkdirSync(join(root, 'uploads'), { mode: 0o700 })
      const sql = new DatabaseSync(join(root, 'shop.sqlite'))
      try {
        sql.exec(readFileSync(new URL('../server/schema.sql', import.meta.url), 'utf8'))
        sql.prepare('INSERT INTO settings VALUES(1,?)').run(JSON.stringify(DEFAULT_SETTINGS))
        const admin = { id: 's1001', username: 'auditadmin', name: '店主', role: 'admin', status: 'active', contact: '', createdAt: at, lastLoginAt: null, mustChangePassword: false }
        sql.prepare('INSERT INTO staff(id,doc,password_hash) VALUES(?,?,?)').run(admin.id, JSON.stringify(admin), hashPassword(password))
        sql.prepare('INSERT INTO booster_profiles VALUES(?,?)').run(admin.id, JSON.stringify({ games: [], online: false, maxActive: 3 }))
        const log = sql.prepare('INSERT INTO audit_logs(at,actor,action,target,outcome) VALUES(?,?,?,?,?)')
        log.run(at, 'staff:s1001', 'POST /admin/setup', null, 200)
        log.run(at + 1, 'guest', 'POST /admin/login', null, 400)
        sql.exec('PRAGMA user_version=1')
      } finally { sql.close() }
    }
    shop = await localShop({ prepare })
    const backups = () => readdirSync(join(shop.root, 'backups')).filter(name => name.startsWith('upgrade-'))
    expect(backups()).toHaveLength(1)
    const rows = 'SELECT id,at,actor,action,target,outcome FROM audit_logs WHERE at<? ORDER BY id'
    const old = shop.db.sql.prepare(rows).all(at + 2)
    expect(old).toHaveLength(2)
    expect(shop.db.sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
    const admin = shop.client()
    await admin.post('/admin/login', { username: 'auditadmin', password })
    const log = await admin.get(audit)
    expect(log.limits).toEqual([])
    expect(log.list.find(e => e.action === 'POST /admin/login' && e.outcome === 400)).toMatchObject({
      actor: '访客', reason: '旧版未记录具体原因',
    })
    // 旧日志只记了员工编号，升级后按新的员工列显示账号和姓名。
    expect(log.list.find(e => e.action === 'POST /admin/setup')).toMatchObject({
      actor: '店主', username: 'auditadmin', role: 'admin', outcome: 200, reason: '',
    })
    expect(shop.db.load('staff')).toMatchObject([{ id: 's1001', role: 'admin', games: [] }])
    expect(shop.db.sql.prepare('SELECT count(*) AS n FROM booster_profiles').get().n).toBe(0)
    await shop.restart()
    expect(shop.db.sql.prepare(rows).all(at + 2)).toEqual(old)
    expect(backups()).toHaveLength(1)
  }, 30000)
})
