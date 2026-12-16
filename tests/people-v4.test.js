// 人员分层（v4）：真实的 v3 → v4 升级、对账、约束、转岗、回滚、备份与恢复。
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, SCHEMA_VERSION } from '../server/database.mjs'
import { backup, restore } from '../server/maintenance.mjs'
import { startServer } from '../server/index.mjs'
import { trialStaff } from '../server/trial-data.mjs'
import { legacyDatabase, sampleV3 } from './fixtures/legacy-db.js'

let root
const dbFile = () => join(root, 'shop.sqlite')
const readOnly = (fn, file = dbFile()) => {
  const sql = new DatabaseSync(file, { readOnly: true })
  try { return fn(sql) } finally { sql.close() }
}
const versionOf = (file) => readOnly(sql => sql.prepare('PRAGMA user_version').get().user_version, file)
const upgrades = () => existsSync(join(root, 'backups')) ? readdirSync(join(root, 'backups')).filter(n => n.startsWith('upgrade-')) : []

beforeEach(() => { root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-shop-v4-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 3 }) })

describe('v3 → v4 升级结果', () => {
  let db
  beforeEach(() => {
    legacyDatabase(root, 3, sampleV3)
    db = openDatabase(root)
  })
  afterEach(() => db.close())

  it('员工、档案、专区和买家拆成真正的列，外键完好，版本为 4', () => {
    const { sql } = db
    expect(sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
    expect(sql.prepare('PRAGMA foreign_keys').get().foreign_keys).toBe(1)
    expect(sql.prepare('PRAGMA foreign_key_check').all()).toEqual([])
    const staff = sql.prepare('SELECT id, role, status, employee_no, kook_id, password_hash, booster_archive, extra FROM staff ORDER BY rowid').all()
    expect(staff.map(s => s.id)).toEqual(['s1', 's2', 's3', 'b1', 'b2', 'b3'])
    expect(staff.find(s => s.id === 's1')).toMatchObject({ role: 'admin', kook_id: '900001', employee_no: null })
    expect(staff.find(s => s.id === 'b2')).toMatchObject({ password_hash: null, extra: JSON.stringify({ legacyFlag: 'keep-me' }) })
    expect(staff.find(s => s.id === 'b3').status).toBe('disabled')
    // 占位档案丢弃，有内容的旧档案进归档；现役档案只属于打手。
    expect(staff.find(s => s.id === 's2').booster_archive).toBeNull()
    expect(JSON.parse(staff.find(s => s.id === 's3').booster_archive)).toEqual({ gender: 'female', rank: 'PRO', bio: '曾是打手', avatar: '' })
    expect(sql.prepare('SELECT staff_id FROM booster_profiles ORDER BY staff_id').all().map(r => r.staff_id)).toEqual(['b1', 'b2', 'b3'])
    expect(sql.prepare("SELECT category_id, position FROM booster_games WHERE staff_id='b1' ORDER BY position").all())
      .toEqual([{ category_id: 'g1', position: 0 }, { category_id: 'g2', position: 1 }])
    const buyer = sql.prepare("SELECT * FROM users WHERE id='20001'").get()
    expect(buyer).toMatchObject({ birthday: '02-29', family_locked_at: 5000, family_locked_count: 2, phone: '13800000000', admin_remark: '老客' })
    expect(JSON.parse(buyer.extra)).toEqual({ note2: 'legacy' })
    expect(buyer.password_hash).toBe('pw-20001')
    expect(sql.prepare("SELECT birthday FROM users WHERE id='20002'").get().birthday).toBeNull()
    expect(sql.prepare('SELECT user_id, staff_id, position FROM vip_family ORDER BY position').all())
      .toEqual([{ user_id: '20001', staff_id: 'b1', position: 0 }, { user_id: '20001', staff_id: 'b2', position: 1 }])
    expect(sql.prepare("SELECT id, cs_id FROM orders ORDER BY id").all())
      .toEqual([{ id: 'o1', cs_id: 's2' }, { id: 'o2', cs_id: 's1' }, { id: 'o3', cs_id: 's2' }, { id: 'o4', cs_id: null }])
  })

  it('业务层读到的员工和买家与升级前形状一致', () => {
    const staff = db.load('staff')
    expect(staff.find(s => s.id === 'b1')).toMatchObject({
      role: 'booster', games: ['g1', 'g2'], online: true, maxActive: 2, passwordHash: 'hash-b1',
      profile: { gender: 'male', rank: '魔王', bio: '主玩机密', avatar: '' }, employeeNo: '', internalNote: '',
    })
    expect(staff.find(s => s.id === 's1')).toMatchObject({ kookId: '900001', games: [], online: false, mustChangePassword: false })
    expect(staff.find(s => s.id === 's2')).not.toHaveProperty('kookId')
    expect(staff.find(s => s.id === 's2')).not.toHaveProperty('profile')
    expect(staff.find(s => s.id === 's3')).toMatchObject({ role: 'cs', games: [], profile: { rank: 'PRO' } })
    expect(staff.find(s => s.id === 'b2')).toMatchObject({ passwordHash: null, legacyFlag: 'keep-me' })
    const users = db.load('users')
    expect(users.find(u => u.id === '20001')).toMatchObject({
      nickname: '买家甲', birthday: '02-29', familyLockedAt: 5000, familyLockedCount: 2, note2: 'legacy', familyIds: ['b1', 'b2'],
    })
    expect(users.find(u => u.id === '20002')).not.toHaveProperty('birthday')
  })

  it('查询视图：手上单数与派单台同口径，专区按顺序拼接，不含内部备注', () => {
    const { sql } = db
    expect(sql.prepare("SELECT games, active_orders, online, max_active FROM v_boosters WHERE id='b1'").get())
      .toEqual({ games: '机密、绝密', active_orders: 2, online: 1, max_active: 2 })
    expect(sql.prepare("SELECT active_orders FROM v_boosters WHERE id='b2'").get().active_orders).toBe(0)
    const columns = sql.prepare('SELECT name FROM pragma_table_info(?)')
    for (const view of ['v_staff', 'v_boosters', 'v_buyers']) {
      const names = columns.all(view).map(c => c.name)
      expect(names).not.toContain('internal_note')
      expect(names).not.toContain('booster_archive')
      expect(names).not.toContain('password_hash')
    }
    expect(sql.prepare("SELECT role_text, has_login FROM v_staff WHERE id='b2'").get()).toEqual({ role_text: '打手', has_login: 0 })
    expect(sql.prepare("SELECT order_count, family_size FROM v_buyers WHERE id='20001'").get()).toEqual({ order_count: 2, family_size: 2 })
  })

  it('转岗：打手转客服时不展示打手资料，转回后恢复原资料，专区按本次选择', () => {
    let staff = db.load('staff')
    Object.assign(staff.find(s => s.id === 'b1'), { role: 'cs', games: [] })
    db.transaction(() => db.save('staff', staff))
    const { sql } = db
    expect(sql.prepare("SELECT count(*) AS n FROM booster_profiles WHERE staff_id='b1'").get().n).toBe(0)
    expect(sql.prepare("SELECT count(*) AS n FROM booster_games WHERE staff_id='b1'").get().n).toBe(0)
    expect(JSON.parse(sql.prepare("SELECT booster_archive FROM staff WHERE id='b1'").get().booster_archive)).toMatchObject({ rank: '魔王' })
    expect(db.load('staff').find(s => s.id === 'b1')).toMatchObject({ role: 'cs', games: [], online: false })
    // 历史派单、固排和小家庭仍然引用员工账号。
    expect(sql.prepare("SELECT count(*) AS n FROM order_assignments WHERE staff_id='b1'").get().n).toBe(3)
    expect(sql.prepare("SELECT count(*) AS n FROM vip_family WHERE staff_id='b1'").get().n).toBe(1)
    staff = db.load('staff')
    Object.assign(staff.find(s => s.id === 'b1'), { role: 'booster', games: ['g2'] })
    db.transaction(() => db.save('staff', staff))
    expect(db.load('staff').find(s => s.id === 'b1')).toMatchObject({
      role: 'booster', games: ['g2'], profile: { gender: 'male', rank: '魔王', bio: '主玩机密' },
    })
    expect(sql.prepare("SELECT booster_archive FROM staff WHERE id='b1'").get().booster_archive).toBeNull()
  })

  it('分类整表重写（隐藏再恢复）不影响打手专区和顺序', () => {
    const before = db.sql.prepare('SELECT * FROM booster_games ORDER BY staff_id, position').all()
    const categories = db.load('categories')
    categories[0].visible = false
    db.transaction(() => db.save('categories', categories))
    categories[0].visible = true
    db.transaction(() => db.save('categories', categories))
    expect(db.sql.prepare('SELECT * FROM booster_games ORDER BY staff_id, position').all()).toEqual(before)
  })

  it('未知字段在改昵称、改姓名、改密后再读仍保留', () => {
    const users = db.load('users')
    users.find(u => u.id === '20001').nickname = '新昵称'
    db.transaction(() => db.save('users', users))
    db.sql.prepare("UPDATE users SET password_hash='pw-new' WHERE id='20001'").run()
    expect(db.load('users').find(u => u.id === '20001')).toMatchObject({ nickname: '新昵称', note2: 'legacy', familyLockedCount: 2 })
    const staff = db.load('staff')
    staff.find(s => s.id === 'b2').name = '凉月改'
    db.transaction(() => db.save('staff', staff))
    expect(db.load('staff').find(s => s.id === 'b2')).toMatchObject({ name: '凉月改', legacyFlag: 'keep-me' })
  })

  it('数据库约束和触发器拦截重复工号、非法取值、非打手档案和带档案直接转岗', () => {
    const { sql } = db
    sql.prepare("UPDATE staff SET employee_no='KF-01' WHERE id='s2'").run()
    expect(() => sql.prepare("UPDATE staff SET employee_no='KF-01' WHERE id='s1'").run()).toThrow(/UNIQUE/)
    // 库里只存大写；小写由业务层转换，直接写入会被格式检查拦下。
    expect(() => sql.prepare("UPDATE staff SET employee_no='kf-02' WHERE id='s1'").run()).toThrow(/CHECK/)
    expect(() => sql.prepare("UPDATE staff SET employee_no='kf 01' WHERE id='s1'").run()).toThrow(/CHECK/)
    expect(() => sql.prepare("UPDATE staff SET role='owner' WHERE id='s1'").run()).toThrow(/CHECK/)
    expect(() => sql.prepare("UPDATE staff SET status='gone' WHERE id='s1'").run()).toThrow(/CHECK/)
    expect(() => sql.prepare("UPDATE users SET birthday='2-9' WHERE id='20001'").run()).toThrow(/CHECK/)
    expect(() => sql.prepare("INSERT INTO booster_profiles(staff_id) VALUES('s2')").run()).toThrow(/只有打手/)
    expect(() => sql.prepare("UPDATE staff SET role='cs' WHERE id='b1'").run()).toThrow(/归档/)
    expect(() => sql.prepare("INSERT INTO booster_games VALUES('s2','g1',0)").run()).toThrow(/FOREIGN KEY/)
    expect(() => sql.prepare("UPDATE booster_profiles SET max_active=30 WHERE staff_id='b1'").run()).toThrow(/CHECK/)
  })
})

describe('升级失败与重复启动', () => {
  it('换表后失败整体回滚，原库仍是完整的 v3；成功后再次打开不重复迁移', () => {
    legacyDatabase(root, 3, sampleV3)
    expect(() => openDatabase(root, { afterSwap: () => { throw new Error('模拟换表后失败') } })).toThrow('模拟换表后失败')
    expect(versionOf(dbFile())).toBe(3)
    expect(readOnly(sql => sql.prepare("SELECT doc->>'name' AS name FROM staff WHERE id='b1'").get().name)).toBe('夜神')
    expect(readOnly(sql => sql.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name LIKE '%_v4'").get().n)).toBe(0)
    const db = openDatabase(root)
    const snapshot = JSON.stringify(db.load('staff'))
    db.close()
    const again = openDatabase(root)
    try {
      expect(JSON.stringify(again.load('staff'))).toBe(snapshot)
      expect(again.sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
    } finally { again.close() }
  })

  it('升级前检查列出出问题的记录编号并保持旧库不变', () => {
    legacyDatabase(root, 3, (w) => {
      sampleV3(w)
      w.sql.prepare("UPDATE booster_profiles SET doc=json_set(doc,'$.games','g1') WHERE staff_id='b2'").run()
      w.sql.prepare("UPDATE users SET doc=json_set(doc,'$.birthday','2月9日') WHERE id='20002'").run()
    })
    expect(() => openDatabase(root)).toThrow(/打手专区不是数组：b2.*买家生日格式无效：20002/)
    expect(versionOf(dbFile())).toBe(3)
  })
})

describe('升级前自动备份', () => {
  it('服务启动首次打开 v3 时先拍快照，快照仍是 v3；再次启动不重复备份', async () => {
    legacyDatabase(root, 3, sampleV3)
    let server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
    await server.close()
    expect(upgrades()).toHaveLength(1)
    expect(versionOf(join(root, 'backups', upgrades()[0], 'shop.sqlite'))).toBe(3)
    expect(versionOf(dbFile())).toBe(SCHEMA_VERSION)
    server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
    await server.close()
    expect(upgrades()).toHaveLength(1)
  })

  it('备份失败时停止启动，原库保持 v3', async () => {
    legacyDatabase(root, 3, sampleV3)
    rmSync(join(root, 'uploads'), { recursive: true })
    await expect(startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })).rejects.toThrow(/上传目录/)
    expect(versionOf(dbFile())).toBe(3)
  })

  it('新建的空库不备份', async () => {
    const server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
    await server.close()
    expect(upgrades()).toHaveLength(0)
    expect(versionOf(dbFile())).toBe(SCHEMA_VERSION)
  })

  it('离线找回管理员首次打开 v3 时同样先备份', () => {
    legacyDatabase(root, 3, sampleV3)
    const run = spawnSync(process.execPath, ['--no-warnings', 'server/maintenance.mjs', 'recover', 's1'], {
      env: { ...process.env, SHOP_DATA_DIR: root }, encoding: 'utf8',
    })
    expect(run.status, run.stderr).toBe(0)
    expect(upgrades()).toHaveLength(1)
    expect(versionOf(join(root, 'backups', upgrades()[0], 'shop.sqlite'))).toBe(3)
    expect(versionOf(dbFile())).toBe(SCHEMA_VERSION)
  })

  it('从 v3 备份恢复会在暂存副本上升级，源备份不变', () => {
    legacyDatabase(root, 3, sampleV3)
    const id = backup(root)
    openDatabase(root).close()
    restore(root, id)
    expect(versionOf(dbFile())).toBe(SCHEMA_VERSION)
    expect(versionOf(join(root, 'backups', id, 'shop.sqlite'))).toBe(3)
    const db = openDatabase(root)
    try {
      expect(db.load('staff').find(s => s.id === 'b1').games).toEqual(['g1', 'g2'])
    } finally { db.close() }
  })
})

describe('内测导入兼容 v3 与 v4 源库', () => {
  const pick = (records) => records.find(r => r.role === 'booster')
  it('两种源库读出同一名打手的等级、专区和 KOOK', () => {
    legacyDatabase(root, 3, (w) => {
      sampleV3(w)
      w.sql.prepare("UPDATE staff SET doc=json_set(doc,'$.kookId','900002') WHERE id='b1'").run()
    })
    const v3 = readOnly(sql => trialStaff(sql, 'trial_a=夜神'))
    openDatabase(root).close()
    const v4 = readOnly(sql => trialStaff(sql, 'trial_a=夜神'))
    expect(pick(v3)).toEqual({ username: 'trial_a', name: '夜神', role: 'booster', games: ['g1', 'g2'], kookId: '900002', profile: { rank: '魔王', gender: '', bio: '', avatar: '' } })
    expect(pick(v4)).toEqual(pick(v3))
  })
})
