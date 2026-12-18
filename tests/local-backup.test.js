import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, realpathSync, rmSync, unlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { openDatabase } from '../server/database.mjs'
import { acquireLock, backup, dailyBackup, restore, scheduleBackups, verify } from '../server/maintenance.mjs'

const script = fileURLToPath(new URL('../server/maintenance.mjs', import.meta.url))
const temp = realpathSync(tmpdir())
const image = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aKu8AAAAASUVORK5CYII='
let root, db
const close = () => {
  db?.close()
  db = null
}
function cli(...args) {
  return spawnSync(process.execPath, [script, ...args], {
    env: { ...process.env, SHOP_DATA_DIR: root }, encoding: 'utf8', windowsHide: true,
  })
}
function addFile(owner) {
  return db.transaction(() => db.media.save(image, 'avatar', owner)).split('/').at(-1)
}

beforeEach(() => {
  root = mkdtempSync(join(temp, 'h5shop-backup-'))
  db = openDatabase(root)
})
afterEach(() => {
  vi.useRealTimers()
  close()
  if (dirname(realpathSync(root)) === temp && /^h5shop-backup-[a-zA-Z0-9]{6}$/.test(basename(root))) {
    rmSync(root, { recursive: true, maxRetries: 3 })
  }
})

describe('本机备份和恢复', () => {
  it('运行期间可联机备份和校验，恢复保留之前的快照并作废所有登录', () => {
    const release = acquireLock(root)
    let id, first, second
    try {
      first = addFile('buyer-a')
      const session = db.sql.prepare('INSERT INTO sessions VALUES(?,?,?,?)')
      for (const role of ['buyer', 'staff']) session.run(role, role, role, Date.now() + 60_000)
      db.save('users', [{ id: '20001', username: 'kook-1', nickname: '老会员', managed: true }])
      db.sql.prepare('INSERT INTO customer_activations VALUES(?,?,?,?)').run('20001', '9001', 'test-digest', Date.now() + 60_000)
      const result = cli('backup')
      expect(result.status, result.stderr).toBe(0)
      id = result.stdout.trim().split(' ').at(-1)
      expect(verify(root, id)).toBe(1)
      second = addFile('buyer-b')
      expect(verify(root)).toBe(2)
      expect(cli('verify', id).status).toBe(0)
      expect(() => restore(root, id)).toThrow(/停止服务/)
      expect(() => acquireLock(root)).toThrow(/停止服务/)
    } finally {
      close()
      release()
    }
    const safety = restore(root, id)
    expect(safety).toMatch(/^safety-/)
    expect(verify(root, safety)).toBe(2)
    expect(verify(root)).toBe(1)
    expect(readdirSync(join(root, 'uploads'))).toEqual([first])
    expect(readdirSync(join(root, 'backups', safety, 'uploads'))).toContain(second)
    db = openDatabase(root)
    expect(db.sql.prepare('SELECT * FROM sessions').all()).toEqual([])
    expect(db.sql.prepare('SELECT * FROM customer_activations').all()).toEqual([])
    expect(db.sql.prepare("SELECT target FROM audit_logs WHERE action='store.restored'").get().target).toBe(id)
  })

  it('损坏、缺失、外键错误和非法编号会被拒绝，恢复不会覆盖当前数据', () => {
    const file = addFile('owner')
    const id = backup(root)
    const dir = join(root, 'backups', id)
    writeFileSync(join(dir, 'uploads', file), 'bad')
    expect(() => verify(root, id)).toThrow(/上传文件/)
    expect(() => restore(root, id)).toThrow(/上传文件/)
    expect(() => restore(root, '../outside')).toThrow(/编号/)
    expect(verify(root)).toBe(1)
    writeFileSync(join(dir, 'shop.sqlite'), 'bad')
    expect(() => verify(root, id)).toThrow(/数据库校验/)
    db.sql.exec("PRAGMA foreign_keys=OFF; INSERT INTO partners VALUES ('a','b',1); PRAGMA foreign_keys=ON")
    expect(() => verify(root)).toThrow(/外键/)
    expect(() => backup(root)).toThrow(/外键/)
    expect(readdirSync(join(root, 'backups'))).toEqual([id])
  })

  it.each(['图片', '数据库'])('当前%s损坏时先保留原始文件再恢复', (target) => {
    const file = addFile('owner')
    const id = backup(root)
    close()
    if (target === '图片') unlinkSync(join(root, 'uploads', file))
    else writeFileSync(join(root, 'shop.sqlite'), 'damaged database')
    const raw = restore(root, id)
    expect(raw).toMatch(/^damaged-/)
    expect(existsSync(join(root, 'backups', raw, 'shop.sqlite'))).toBe(true)
    expect(verify(root)).toBe(1)
  })

  it('北京时间零点切换，每天一次，清理过期自动备份，手动备份保留', () => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-14T15:59:59.500Z'))
    const manual = backup(root)
    const oldest = dailyBackup(root, Date.now() - 29 * 86_400_000)
    const stop = scheduleBackups(db)
    try {
      expect(dailyBackup(root)).toBe('auto-2026-12-14')
      const list = () => readdirSync(join(root, 'backups')).sort()
      expect(list()).toEqual([oldest, 'auto-2026-12-14', manual])
      vi.advanceTimersByTime(500)
      expect(list()).toEqual(['auto-2026-12-14', 'auto-2026-12-15', manual])
    } finally { stop() }
    expect(vi.getTimerCount()).toBe(0)
  })

  it('进程异常退出后自动释放服务锁', () => {
    const url = new URL('../server/maintenance.mjs', import.meta.url).href
    const child = spawnSync(process.execPath, ['--input-type=module', '-e',
      'import {acquireLock} from ' + JSON.stringify(url) + ';acquireLock(process.argv[1]);process.exit(42)', root,
    ], { windowsHide: true })
    expect(child.status).toBe(42)
    const release = acquireLock(root)
    release()
  })

  it('离线管理员恢复受进程锁保护，新密码必须更改', () => {
    db.transaction(() => {
      db.save('staff', [{ id: 'owner', role: 'admin', username: 'owner', status: 'active' }])
      db.sql.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run('key', 'staff', 'owner', Date.now() + 60_000)
    })
    const release = acquireLock(root)
    try {
      expect(cli('recover', 'owner').stderr).toContain('停止服务')
    } finally { close(); release() }
    const result = cli('recover', 'owner')
    expect(result.status, result.stderr).toBe(0)
    expect(result.stdout).toMatch(/临时密码/)
    db = openDatabase(root)
    expect(db.load('staff')[0].mustChangePassword).toBe(true)
    expect(db.sql.prepare('SELECT * FROM sessions').all()).toEqual([])
    expect(db.sql.prepare('SELECT * FROM customer_activations').all()).toEqual([])
    const again = acquireLock(root)
    again()
  })
})
