// 顾客名册（v5）：从真实的 v4 库升级、升级前备份、名册读写和视图。
import { mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase, SCHEMA_VERSION } from '../server/database.mjs'
import { startServer } from '../server/index.mjs'
import { migratePeople } from '../server/people-v4.mjs'
import { legacyDatabase, sampleV3 } from './fixtures/legacy-db.js'

let root
beforeEach(() => { root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-shop-v5-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 3 }) })

// 造一个真正的 v4 库：v3 样例 + v4 迁移，不含 v5 的名册。
function legacyV4() {
  legacyDatabase(root, 3, sampleV3)
  const sql = new DatabaseSync(join(root, 'shop.sqlite'))
  try {
    sql.exec('PRAGMA foreign_keys=OFF; BEGIN IMMEDIATE')
    migratePeople(sql)
    sql.exec('PRAGMA user_version=4; COMMIT; PRAGMA foreign_keys=ON')
  } finally { sql.close() }
}
const versionOf = (file) => {
  const sql = new DatabaseSync(file, { readOnly: true })
  try { return sql.prepare('PRAGMA user_version').get().user_version } finally { sql.close() }
}

describe('v4 → v5', () => {
  it('启动时先备份 v4，再加名册表和保底列，已有数据不变', async () => {
    legacyV4()
    const staffBefore = (() => {
      const sql = new DatabaseSync(join(root, 'shop.sqlite'), { readOnly: true })
      try { return sql.prepare('SELECT * FROM staff ORDER BY id').all() } finally { sql.close() }
    })()
    const server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
    try {
      const { sql } = server.db
      expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(5)
      expect(sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
      expect(sql.prepare('SELECT * FROM staff ORDER BY id').all()).toEqual(staffBefore.map((s) => ({ ...s, phone: '', legacy_id: null })))
      expect(sql.prepare('SELECT id, vip_floor FROM users ORDER BY id').all()).toEqual([{ id: '20001', vip_floor: 0 }, { id: '20002', vip_floor: 0 }])
      expect(sql.prepare('SELECT count(*) AS n FROM customer_roster').get().n).toBe(0)
      expect(server.db.load('users').every((u) => u.vipFloor === 0)).toBe(true)
    } finally { await server.close() }
    const upgrades = readdirSync(join(root, 'backups')).filter((n) => n.startsWith('upgrade-'))
    expect(upgrades).toHaveLength(1)
    expect(versionOf(join(root, 'backups', upgrades[0], 'shop.sqlite'))).toBe(4)
  })
})

describe('v5 → v6', () => {
  it('启动时先备份 v5，再给名册加 KOOK ID 列，已有名册不变', async () => {
    legacyV4()
    const sql = new DatabaseSync(join(root, 'shop.sqlite'))
    try {
      sql.exec(readFileSync(new URL('../server/roster-v5.sql', import.meta.url), 'utf8'))
      sql.prepare("INSERT INTO customer_roster(kook_name, vip_floor, created_at, updated_at) VALUES('虎尊', 6, 1, 1)").run()
      sql.exec('PRAGMA user_version=5')
    } finally { sql.close() }
    const server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
    try {
      expect(server.db.sql.prepare('PRAGMA user_version').get().user_version).toBe(SCHEMA_VERSION)
      expect(server.db.load('customers')).toMatchObject([{ kookName: '虎尊', vipFloor: 6, kookId: '' }])
    } finally { await server.close() }
    const upgrades = readdirSync(join(root, 'backups')).filter((n) => n.startsWith('upgrade-'))
    expect(upgrades).toHaveLength(1)
    expect(versionOf(join(root, 'backups', upgrades[0], 'shop.sqlite'))).toBe(5)
  })
})

describe('名册读写', () => {
  let db
  beforeEach(() => {
    legacyDatabase(root, 3, sampleV3)
    db = openDatabase(root)
  })
  afterEach(() => db.close())

  const row = (id, kookName, vipFloor, userId = '', kookId = '') => ({ id, kookName, kookTag: '', vipFloor, userId, kookId, note: '', source: '测试', createdAt: 1, updatedAt: 1 })

  it('按编号新增、更新、删除；关联可以在一次保存里从一条换到另一条', () => {
    db.transaction(() => db.save('customers', [row(1, '甲', 3, '20001'), row(2, '乙', 0)]))
    expect(db.load('customers')).toEqual([row(1, '甲', 3, '20001'), row(2, '乙', 0)])
    db.transaction(() => db.save('customers', [row(1, '甲', 3), row(2, '乙', 0, '20001')]))
    expect(db.load('customers').map((c) => c.userId)).toEqual(['', '20001'])
    db.transaction(() => db.save('customers', [row(2, '乙', 0, '20001')]))
    expect(db.load('customers').map((c) => c.id)).toEqual([2])
    expect(() => db.transaction(() => db.save('customers', [row(2, '乙', 0, '20001'), row(3, '丙', 1, '20001')]))).toThrow(/UNIQUE/)
    expect(() => db.transaction(() => db.save('customers', [row(4, '丁', 9)]))).toThrow(/CHECK/)
    expect(() => db.transaction(() => db.save('customers', [row(5, '戊', 1, 'nobody')]))).toThrow(/FOREIGN KEY/)
  })

  it('v6：KOOK ID 非空时唯一；一次保存里可以在两条之间互换 KOOK ID 和昵称', () => {
    db.transaction(() => db.save('customers', [row(1, '甲', 1, '', '111'), row(2, '乙', 2, '', '222')]))
    db.transaction(() => db.save('customers', [row(1, '乙', 1, '', '222'), row(2, '甲', 2, '', '111')]))
    expect(db.load('customers').map((c) => [c.kookName, c.kookId])).toEqual([['乙', '222'], ['甲', '111']])
    expect(() => db.transaction(() => db.save('customers', [row(1, '乙', 1, '', '9'), row(2, '甲', 2, '', '9')]))).toThrow(/UNIQUE/)
    db.transaction(() => db.save('customers', [row(1, '乙', 1), row(2, '甲', 2)]))
    expect(db.load('customers').map((c) => c.kookId)).toEqual(['', ''])
  })

  it('买家的保底等级随资料一起读写；视图带出名册昵称和保底', () => {
    const users = db.load('users')
    users.find((u) => u.id === '20001').vipFloor = 4
    db.transaction(() => {
      db.save('users', users)
      db.save('customers', [row(1, '虎尊', 4, '20001')])
    })
    expect(db.load('users').find((u) => u.id === '20001').vipFloor).toBe(4)
    expect(db.sql.prepare("SELECT kook_name, vip_floor FROM v_buyers WHERE id = '20001'").get()).toEqual({ kook_name: '虎尊', vip_floor: 4 })
    expect(db.sql.prepare("SELECT kook_name, vip_floor FROM v_buyers WHERE id = '20002'").get()).toEqual({ kook_name: null, vip_floor: 0 })
  })
})
