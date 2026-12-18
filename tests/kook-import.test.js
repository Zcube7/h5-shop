// 导入 KOOK 成员名单：读 xlsx、姓名清理、按标签分类、预览与写入、重复导入、命令行。
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { openDatabase } from '../server/database.mjs'
import { startServer } from '../server/index.mjs'
import { applyImport, classify, formatPlan, parseMembers, planImport, staffName } from '../server/kook-import.mjs'
import { readSheet, readZip, sheetRows } from '../server/xlsx.mjs'
import { workbook, zip } from './fixtures/xlsx.js'

// 合成名单（不是真实成员）：前几行是标题，表头不在第一行，昵称列不在 A 列。
const SAMPLE = [
  ['', '测试电竞（ID 1）', '', ''],
  ['', '成员名单', 'KOOK 右侧成员栏', '2026-12-16T00:00:00.000Z'],
  [],
  ['', '服务器昵称', '等级或身份标签', '原始序号'],
  ['', '玩神丶客服✨小美', '消防员', 1],
  ['', '玩神丶售后✨阿牙', '玩神の售后', 2],
  ['', '大顾客', '𝒗6 ⋆ 玩神', 3],
  ['', ' 板板甲 ', '玩神 ⋆ 板板', 4],
  ['', '玩神✨星星【好朋友版】', '玩神 ⋆ 明星', 5],
  ['', '玩神✨夜神(主玩机密）', '玩神 ⋆ 魔王', 6],
  ['', '玩神✨夜神', '玩神 ⋆ PRO', 7],
  ['', '玩神✨一二三四五六七八九十一二三四五六七八九十一', '玩神 ⋆ 娱乐', 8],
  ['', '路人甲', '路人', 9],
  ['', '玩神丶傻丸✨咖子', '𝒗4 ⋆ 玩大仙', 10],
]

let root
beforeEach(() => { root = mkdtempSync(join(realpathSync(tmpdir()), 'h5-shop-kook-')) })
afterEach(() => { rmSync(root, { recursive: true, force: true, maxRetries: 3 }) })

describe('读取 xlsx', () => {
  it('deflate 与不压缩两种存储、命名空间前缀、共享字符串转义、按关系文件定位工作表', () => {
    for (const options of [{}, { deflate: false }, { prefix: 'x:' }]) {
      const rows = sheetRows(readZip(workbook([['名字', 'A&B <c>', 12], [], ['', '第三行']], options)))
      expect(rows).toEqual([['名字', 'A&B <c>', '12'], [], ['', '第三行']])
    }
  })
  it('不是 xlsx 或缺工作表时给出明确错误', () => {
    expect(() => readZip(Buffer.from('not a zip file at all, definitely not'))).toThrow(/不是有效的 xlsx/)
    expect(() => sheetRows(readZip(zip([{ name: 'xl/workbook.xml', data: '<workbook/>' }])))).toThrow(/没有工作表/)
  })
})

describe('名单规则', () => {
  it('员工姓名去掉前缀和结尾的括号说明', () => {
    expect(staffName('玩神丶客服✨丸子')).toBe('丸子')
    expect(staffName('玩神丶售后✨牙膏')).toBe('牙膏')
    expect(staffName('玩神丶土谷')).toBe('土谷')
    expect(staffName('玩神✨梨花诗(花花咪）')).toBe('梨花诗')
    expect(staffName('玩神✨Darling【July好朋友版】')).toBe('Darling')
    expect(staffName('玩神✨白拓图(我不叫BYT)')).toBe('白拓图')
    expect(staffName('大王条薯')).toBe('大王条薯')
  })

  it('按标签分类：客服与售后、打手等级、VIP 与板板、无法识别', () => {
    expect(classify({ nickname: '玩神丶客服✨丸子', tag: '消防员' })).toEqual({ kind: 'cs', aftersales: false })
    expect(classify({ nickname: '玩神丶售后✨牙膏', tag: '玩神の售后' })).toEqual({ kind: 'cs', aftersales: true })
    expect(classify({ nickname: 'x', tag: '玩神 ⋆ 明星' })).toEqual({ kind: 'booster', rank: '明星' })
    expect(classify({ nickname: 'x', tag: '玩神 ⋆ 技术S' })).toEqual({ kind: 'booster', rank: '技术S' })
    expect(classify({ nickname: 'x', tag: '玩神 ⋆ 板板' })).toEqual({ kind: 'customer', vipFloor: 0 })
    expect(classify({ nickname: '玩神丶傻丸✨咖子', tag: '𝒗4 ⋆ 玩大仙' })).toEqual({ kind: 'customer', vipFloor: 4 })
    expect(classify({ nickname: 'x', tag: '路人' })).toEqual({ kind: 'unknown' })
  })

  it('找到表头、名单日期和原始序号', () => {
    const { date, members } = parseMembers(SAMPLE.map((r) => r.map(String)))
    expect(date).toBe('2026-12-16')
    expect(members).toHaveLength(10)
    expect(members[3]).toEqual({ nickname: '板板甲', tag: '玩神 ⋆ 板板', order: 4 })
    expect(() => parseMembers([['昵称']])).toThrow(/服务器昵称/)
  })
})

describe('预览与写入', () => {
  let db
  beforeEach(() => { db = openDatabase(root) })
  afterEach(() => db.close())
  const members = () => parseMembers(SAMPLE.map((r) => r.map(String)))

  it('同名不同 ID 可以同时导入；ID 重复、缺少 ID 又重名的行不合并', () => {
    const data = parseMembers([
      ['服务器昵称', '身份标签', 'KOOK 用户 ID'],
      ['甲', 'V1', '123456789012345678'], ['甲', 'V2', '9999'],
      ['乙', 'V6', ''], ['乙', 'V4', ''], ['丙', 'V1', '111'], ['丁', 'V3', '111'],
    ])
    const plan = planImport(db, data)
    expect(plan.problems).toHaveLength(4)
    applyImport(db, plan)
    expect(db.load('customers').map(c => [c.kookId, c.userId])).toEqual([['123456789012345678', '20001'], ['9999', '20002']])
    expect(db.load('users').map(u => u.managed)).toEqual([true, true])
    data.members[0].nickname = '甲新名'
    applyImport(db, planImport(db, data))
    expect(db.load('users').map(u => u.nickname)).toEqual(['甲新名', '甲'])
  })

  it('预览不写库；写入后员工不开通登录、专区全选、原昵称进内部备注；顾客进名册', () => {
    const plan = planImport(db, members())
    expect(plan.staff.map((s) => [s.role, s.name, s.rank])).toEqual([
      ['cs', '小美', ''], ['cs', '阿牙', ''], ['booster', '星星', '明星'], ['booster', '夜神', '魔王'],
    ])
    expect(plan.problems.map((p) => p.reason)).toEqual(['名单里重名：夜神', '打手姓名最多 20 个字'])
    expect(plan.unknown.map((m) => m.nickname)).toEqual(['路人甲'])
    expect(plan.customers.map((c) => [c.kookName, c.vipFloor])).toEqual([['大顾客', 6], ['板板甲', 0], ['玩神丶傻丸✨咖子', 4]])
    expect(formatPlan(plan)).toContain('新增打手 2（明星 1、魔王 1）')
    expect(db.load('staff')).toEqual([])
    expect(db.load('customers')).toEqual([])

    expect(applyImport(db, plan, 1000)).toEqual({ staff: 4, customers: 3, updated: 0 })
    const staff = db.load('staff')
    const star = staff.find((s) => s.name === '星星')
    expect(star).toMatchObject({
      role: 'booster', username: 'booster_' + star.id, passwordHash: null, online: false, maxActive: 3,
      games: db.load('categories').map((c) => c.id), profile: { rank: '明星' },
    })
    expect(star.internalNote).toBe('KOOK 原昵称：玩神✨星星【好朋友版】；KOOK 身份：玩神 ⋆ 明星（KOOK 名单 2026-12-16 第 5 位）')
    expect(staff.find((s) => s.name === '阿牙')).toMatchObject({ role: 'cs', username: expect.stringMatching(/^cs_s\d+$/), passwordHash: null })
    expect(staff.find((s) => s.name === '阿牙').internalNote).toContain('玩神の售后（售后）')
    expect(db.load('customers').map((c) => [c.kookName, c.vipFloor, c.userId, c.source])).toEqual([
      ['大顾客', 6, '20001', 'KOOK 名单 2026-12-16 第 3 位'], ['板板甲', 0, '20002', 'KOOK 名单 2026-12-16 第 4 位'],
      ['玩神丶傻丸✨咖子', 4, '20003', 'KOOK 名单 2026-12-16 第 10 位'],
    ])
    const log = db.sql.prepare("SELECT actor, target FROM audit_logs WHERE action = 'kook.import'").get()
    expect(log).toEqual({ actor: 'local', target: '员工 4 · 顾客 3 · 更新 0' })
  })

  it('重复导入：员工跳过不覆盖；无 ID 时不凭昵称更新权益，核实 ID 后按账号更新保底', () => {
    applyImport(db, planImport(db, members()), 1000)
    const again = planImport(db, members())
    expect(again.staff).toEqual([])
    expect(again.skippedStaff).toHaveLength(4)
    expect(again.customers).toEqual([])
    expect(again.sameCustomers).toHaveLength(3)

    const changed = members()
    changed.members[2].tag = '𝒗5 ⋆ 玩神'
    const uncertain = planImport(db, changed)
    expect(uncertain.updatedCustomers).toHaveLength(0)
    expect(uncertain.problems.some(p => p.nickname === '大顾客')).toBe(true)
    expect(db.load('users').map(u => u.vipFloor)).toEqual([6, 0, 4])
    db.transaction(() => {
      const list = db.load('customers')
      list[0].kookId = '88101'
      db.save('customers', list)
    })
    changed.members[2].kookId = '88101'
    const plan = planImport(db, changed)
    expect(plan.updatedCustomers.map((c) => [c.kookName, c.vipFloor])).toEqual([['大顾客', 5]])
    applyImport(db, plan, 2000)
    expect(db.load('customers')[0]).toMatchObject({ vipFloor: 5, userId: '20001', updatedAt: 2000 })
    expect(db.load('users').find((u) => u.id === '20001').vipFloor).toBe(5)
  })
})

describe('命令行', () => {
  const run = (...args) => spawnSync(process.execPath, ['--no-warnings', 'server/maintenance.mjs', 'import-kook', ...args], {
    env: { ...process.env, SHOP_DATA_DIR: root }, encoding: 'utf8',
  })
  let file
  beforeEach(() => {
    mkdirSync(join(root, 'uploads'), { recursive: true })
    openDatabase(root).close()
    file = join(root, 'members.xlsx')
    writeFileSync(file, workbook(SAMPLE))
  })

  it('默认只预览；--apply 先拍手动备份再写入', () => {
    const preview = run(file)
    expect(preview.status, preview.stderr).toBe(0)
    expect(preview.stdout).toContain('新增客服 2：小美、阿牙')
    expect(preview.stdout).toContain('仅预览，未写入')
    let db = openDatabase(root)
    expect(db.load('staff')).toEqual([])
    db.close()
    const applied = run(file, '--apply')
    expect(applied.status, applied.stderr).toBe(0)
    expect(applied.stdout).toMatch(/导入完成：新增员工 4，新增顾客 3，更新顾客 0。导入前备份 manual-/)
    expect(readdirSync(join(root, 'backups')).filter((n) => n.startsWith('manual-'))).toHaveLength(1)
    db = openDatabase(root)
    try {
      expect(db.load('staff')).toHaveLength(4)
      expect(db.load('customers')).toHaveLength(3)
    } finally { db.close() }
  })

  it('服务运行中拒绝执行；多余参数报错', async () => {
    const server = await startServer({ root, port: 0, autoBackup: false, kook: { env: {} } })
    try {
      const busy = run(file)
      expect(busy.status).toBe(1)
      expect(busy.stderr).toContain('店铺服务正在运行')
    } finally { await server.close() }
    const wrong = run(file, '--force')
    expect(wrong.status).toBe(1)
    expect(wrong.stderr).toContain('命令参数过多')
  })

  it('读真实格式的文件：表头不在第一行时也能找到', () => {
    expect(parseMembers(readSheet(file)).members).toHaveLength(10)
  })
})
