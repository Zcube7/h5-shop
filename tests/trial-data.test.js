import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { createApi } from '../server/api.mjs'
import { openDatabase } from '../server/database.mjs'
import { prepareTrial } from '../server/trial-data.mjs'

const temp = realpathSync(tmpdir())
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKu8AAAAASUVORK5CYII='
const picture = () => ({ url: png, w: 1, h: 1 })
const boosters = 'player_a=测试甲,player_b=测试乙'
let dir, sourceRoot, root, source

function seed() {
  const settings = source.load('settings')
  settings.vipThresholds[0] += 150
  settings.orderTypes[0].ratio = 71
  source.save('settings', { ...settings, shopName: '旧店', notice: '旧店公告', contact: 'private-contact' })
  source.save('staff', ['测试甲', '测试乙', '原店员'].map((name, i) => ({
    id: 'old' + i, username: 'private_user' + i, name, role: 'booster', status: 'active',
    games: i ? ['df-war'] : ['df-top', 'df-secret'], online: true, maxActive: 12, contact: 'private-contact',
    profile: { rank: i ? '魔王' : '技术S', gender: 'male', avatar: png, bio: 'private-bio' },
    passwordHash: 'private-hash',
  })))
  source.save('partners', [{ from: 'old0', to: 'old1', accepted: true }])
  const api = createApi(source)
  const password = randomUUID()
  const registered = api('POST', '/auth/register', { username: 'buyer', password, confirmPassword: password })
  api('POST', '/orders/create', {
    goodsId: 'top-01', optionId: 'p04', contactType: 'qq', contact: 'private-buyer',
    teamCode: 'private-team', gameId: 'private-game',
  }, { cookies: parseCookie(registered.cookie), key: randomUUID() })
  source.transaction(() => {
    const categories = source.load('categories').reverse()
    categories[0].visible = false
    source.save('categories', categories)
    const g = source.load('goods').find(item => item.id === 'top-01')
    g.sort = 4321
    g.title = '自订价格表'
    g.options.reverse()
    g.options[0].price = 12345
    g.image = picture()
    g.images = [picture()]
    source.save('goods', [g])
    g.images.push(g.image)
    source.save('goods', [g])
    source.sql.exec("DELETE FROM goods_options WHERE goods_id='top-02'; DELETE FROM goods WHERE id='top-02'")
    source.save('banners', [{ id: 'banner1', title: '活动', visible: true, image: picture() }])
    // 同一商品已被替换的旧图、员工头像和报单图都不应带入。
    source.media.save(png, 'goods', g.id)
    source.save('images', [{ id: 'report1', orderId: source.load('orders')[0].id, image: picture() }])
  })
}

function parseCookie(value) {
  const [name, token] = value.split(';')[0].split('=')
  return { [name]: token }
}

beforeEach(() => {
  dir = mkdtempSync(join(temp, 'h5-trial-test-'))
  sourceRoot = join(dir, 'source')
  root = join(dir, 'trial')
  source = openDatabase(sourceRoot)
})

afterEach(() => {
  source.close()
  if (dirname(realpathSync(dir)) === temp && /^h5-trial-test-[a-zA-Z0-9]{6}$/.test(basename(dir))) {
    rmSync(dir, { recursive: true, maxRetries: 3 })
  }
})

it('只读复制已提交的目录和在用图片，内测账号独立登录且必须先改密码，重复启动不覆盖', () => {
  seed()
  const catalog = Object.fromEntries(['categories', 'goods', 'banners'].map(key => [key, source.load(key)]))
  const settings = source.load('settings')
  const version = () => source.sql.prepare('PRAGMA data_version').get().data_version
  const before = version()
  let accounts
  // 模拟源库在线编辑商品。内测只读取已提交的同一份快照。
  source.sql.exec('BEGIN IMMEDIATE; DELETE FROM goods_options')
  try { accounts = prepareTrial({ sourceRoot, root, boosters }) } finally { source.sql.exec('ROLLBACK') }
  expect(version()).toBe(before)
  expect(source.load('orders')).toHaveLength(1)
  expect(source.load('staff').map(s => s.username)).toEqual(['private_user0', 'private_user1', 'private_user2'])
  expect(accounts.map(({ username, role }) => [username, role])).toEqual([
    ['owner', 'admin'], ['support', 'cs'], ['player_a', 'booster'], ['player_b', 'booster'],
  ])
  expect(accounts.every(a => a.password.length >= 20)).toBe(true)
  expect(new Set(accounts.map(a => a.password)).size).toBe(4)
  const trial = openDatabase(root)
  try {
    for (const [key, rows] of Object.entries(catalog)) expect(trial.load(key)).toEqual(rows)
    const prefs = trial.load('settings')
    expect(prefs).toMatchObject({
      contact: '', shopName: expect.stringContaining('内测'), notice: expect.stringContaining('虚拟资料'),
      vipThresholds: settings.vipThresholds, orderTypes: settings.orderTypes,
    })
    for (const key of ['users', 'orders', 'images', 'partners']) expect(trial.load(key)).toEqual([])
    for (const table of ['sessions', 'order_details', 'request_keys', 'vip_benefits']) {
      expect(trial.sql.prepare('SELECT count(*) AS n FROM ' + table).get().n).toBe(0)
    }
    const files = trial.sql.prepare('SELECT id,purpose FROM files').all()
    expect(files.map(f => f.purpose).sort()).toEqual(['banner', 'goods', 'goods'])
    expect(readdirSync(join(root, 'uploads')).sort()).toEqual(files.map(f => f.id).sort())
    for (const { id } of files) {
      expect(readFileSync(join(root, 'uploads', id))).toEqual(readFileSync(join(sourceRoot, 'uploads', id)))
    }
    const staff = trial.load('staff')
    expect(staff.filter(s => s.role === 'booster')).toMatchObject([
      { name: '测试甲', profile: { rank: '技术S', avatar: '', bio: '' }, games: ['df-top', 'df-secret'], online: false },
      { name: '测试乙', profile: { rank: '魔王', avatar: '', bio: '' }, games: ['df-war'], online: false },
    ])
    expect(staff.every(s => s.status === 'active' && !s.contact && s.mustChangePassword && s.passwordHash.startsWith('scrypt-v1$'))).toBe(true)
    const api = createApi(trial)
    for (const { username, password } of accounts) {
      const login = api('POST', '/admin/login', { username, password })
      const meta = { cookies: parseCookie(login.cookie) }
      expect(login.data.mustChangePassword).toBe(true)
      expect(() => api('GET', '/admin/games', {}, meta)).toThrow(/修改临时密码/)
      const result = api('POST', '/admin/me/password', { oldPassword: password, newPassword: randomUUID() }, meta)
      expect(result.data.mustChangePassword).toBe(false)
    }
    const stored = JSON.stringify([staff, prefs, trial.sql.prepare('SELECT * FROM audit_logs').all()])
    expect(stored.includes('private')).toBe(false)
    expect(accounts.some(a => stored.includes(a.password))).toBe(false)
    trial.save('settings', { ...prefs, shopName: '保留内测改动' })
    expect(prepareTrial({ sourceRoot, root, boosters }).length).toBe(0)
    expect(trial.load('staff').every(s => !s.mustChangePassword)).toBe(true)
    expect(trial.load('settings').shopName).toBe('保留内测改动')
  } finally { trial.close() }
}, 60000)

it('拒绝相同路径和已有普通库，即使目标员工表为空也不覆盖', () => {
  expect(() => prepareTrial({ sourceRoot, root: join(sourceRoot, '.') })).toThrow(/同一目录/)
  const existing = openDatabase(root)
  try {
    const before = existing.load('settings')
    expect(() => prepareTrial({ sourceRoot, root, boosters })).toThrow(/非内测/)
    expect(existing.load('settings')).toEqual(before)
    expect(existing.load('staff')).toEqual([])
  } finally { existing.close() }
})

it('无法唯一匹配打手或图片校验失败时不留下可启动的内测数据库和半份图片', () => {
  expect(() => prepareTrial({ sourceRoot, root, boosters })).toThrow(/测试甲/)
  seed()
  source.sql.exec("UPDATE files SET sha256='invalid' WHERE purpose='banner'")
  expect(() => prepareTrial({ sourceRoot, root, boosters })).toThrow(/图片校验失败/)
  expect(existsSync(join(root, 'shop.sqlite'))).toBe(false)
  expect(readdirSync(join(root, 'uploads'))).toEqual([])
  source.sql.exec("UPDATE staff SET doc=json_set(doc,'$.name','测试乙') WHERE id='old2'")
  expect(() => prepareTrial({ sourceRoot, root, boosters })).toThrow(/测试乙/)
  expect(existsSync(join(root, 'shop.sqlite'))).toBe(false)
})
