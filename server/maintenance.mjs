import { createHash, randomUUID } from 'node:crypto'
import {
  closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync,
  readFileSync, readSync, realpathSync, renameSync, rmSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, join, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { pathToFileURL } from 'node:url'
import { dataDir, externalDir, openDatabase, SCHEMA_VERSION } from './database.mjs'
import { fileName } from './media.mjs'

const DAY = 86_400_000
const BEIJING = 8 * 3_600_000
const dateOf = at => new Date(at + BEIJING).toISOString().slice(0, 10)
const autoId = /^auto-\d{4}-\d{2}-\d{2}$/
const otherId = /^(manual|safety|upgrade)-\d{4}-\d{2}-\d{2}-\d{6}-[a-f0-9]{8}$/
const database = 'shop.sqlite'
class InvalidData extends Error {}

function folder(path) {
  if (!existsSync(path)) mkdirSync(path, { mode: 0o700 })
  if (!lstatSync(path).isDirectory()) throw new Error('目录无效或包含符号链接')
  return path
}

function regular(path) {
  if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) throw new InvalidData('文件缺失或类型无效：' + basename(path))
  return path
}

// 独立锁库不锁业务数据库。由操作系统释放随进程退出的文件锁，无需按 PID 强行解锁。
function lock(root, name) {
  const path = join(root, name + '.lock.sqlite')
  if (existsSync(path)) regular(path)
  const handle = new DatabaseSync(path)
  try {
    handle.exec('PRAGMA busy_timeout=0; BEGIN EXCLUSIVE')
  } catch (err) {
    handle.close()
    if (err.errcode !== 5) throw err
    throw new Error(name === 'service' ? '店铺服务正在运行或正在离线维护，请先停止服务' : '另一个备份或维护操作正在执行')
  }
  let held = true
  return () => {
    if (held) handle.close()
    held = false
  }
}

export const acquireLock = root => lock(externalDir(root), 'service')

function withMaintenance(root, fn, offline = false) {
  const dir = externalDir(root)
  const unlock = lock(dir, 'maintenance')
  try {
    const release = offline && acquireLock(dir)
    try { return fn(dir) } finally { if (release) release() }
  } finally { unlock() }
}

function checksum(path) {
  const hash = createHash('sha256')
  const buffer = Buffer.allocUnsafe(128 * 1024)
  const fd = openSync(regular(path), 'r')
  try {
    let size
    while ((size = readSync(fd, buffer, 0, buffer.length, null))) hash.update(buffer.subarray(0, size))
    return hash.digest('hex')
  } finally { closeSync(fd) }
}

function readDatabase(dir, fn) {
  const sql = new DatabaseSync(regular(join(dir, database)), { readOnly: true })
  try {
    sql.exec('PRAGMA busy_timeout=5000; PRAGMA trusted_schema=OFF')
    return fn(sql)
  } finally { sql.close() }
}

function inventory(dir) {
  return readDatabase(dir, sql => {
    sql.exec('BEGIN')
    const check = sql.prepare('PRAGMA integrity_check').all()
    if (check.length !== 1 || check[0].integrity_check !== 'ok') throw new InvalidData('数据库完整性校验失败')
    if (sql.prepare('PRAGMA foreign_key_check').get()) throw new InvalidData('数据库外键校验失败')
    return sql.prepare('SELECT id,bytes,sha256 FROM files ORDER BY id').all()
  })
}

// 上传文件按 UUID 新增且不可变。以数据库快照的清单为准，避免复制尚未提交的上传。
function checkFiles(dir, rows, target = null) {
  const uploads = join(dir, 'uploads')
  if (!lstatSync(uploads, { throwIfNoEntry: false })?.isDirectory()) throw new InvalidData('上传目录无效')
  const output = target && folder(join(target, 'uploads'))
  for (const row of rows) {
    const id = fileName(row.id)
    const source = regular(join(uploads, id))
    const path = output ? join(output, id) : source
    if (output) copyFileSync(source, path)
    if (lstatSync(path).size !== row.bytes || checksum(path) !== row.sha256) throw new InvalidData('上传文件校验失败：' + id)
  }
}

function backupPath(root, id) {
  if (typeof id !== 'string' || !(autoId.test(id) || otherId.test(id))) throw new Error('备份编号无效')
  const location = join(folder(join(root, 'backups')), id)
  if (!lstatSync(location, { throwIfNoEntry: false })?.isDirectory()) throw new Error('找不到备份 ' + id)
  return location
}

function checkBackup(dir, id) {
  const manifest = JSON.parse(readFileSync(regular(join(dir, 'manifest.json')), 'utf8'))
  if (manifest.id !== id || manifest.sha256 !== checksum(join(dir, database))) throw new Error('备份数据库校验失败')
  for (const suffix of ['-wal', '-journal']) {
    if (lstatSync(join(dir, database + suffix), { throwIfNoEntry: false })?.size) throw new Error('备份包含未合并的日志')
  }
  const rows = inventory(dir)
  checkFiles(dir, rows)
  if (rows.length !== manifest.files || readdirSync(join(dir, 'uploads')).length !== rows.length) throw new Error('备份文件数不匹配')
  return rows
}

export function verify(root, id) {
  return withMaintenance(root, dir => {
    if (id !== undefined) return checkBackup(backupPath(dir, id), id).length
    const rows = inventory(dir)
    checkFiles(dir, rows)
    return rows.length
  })
}

function removeOwned(parent, path) {
  // 只清理指定父目录下由本模块生成的暂存目录或过期自动备份。
  if (!existsSync(path)) return
  if ((!autoId.test(basename(path)) && !/^\.stage-[a-zA-Z0-9]{6}$/.test(basename(path))) ||
      !lstatSync(path).isDirectory() || dirname(realpathSync(path)) !== realpathSync(parent)) {
    throw new Error('拒绝清理目录范围之外的文件')
  }
  rmSync(path, { recursive: true })
}

function snapshot(root, kind, at = Date.now()) {
  const parent = folder(join(root, 'backups'))
  const date = dateOf(at)
  const time = new Date(at + BEIJING).toISOString().slice(11, 19).replaceAll(':', '')
  const id = kind === 'auto' ? 'auto-' + date : [kind, date, time, randomUUID().slice(0, 8)].join('-')
  if (kind === 'auto' && existsSync(join(parent, id))) {
    checkBackup(backupPath(root, id), id)
    return id
  }
  const stage = mkdtempSync(join(parent, '.stage-'))
  try {
    const target = join(stage, database)
    readDatabase(root, sql => sql.prepare('VACUUM INTO ?').run(target))
    const rows = inventory(stage)
    checkFiles(root, rows, stage)
    const manifest = { id, createdAt: at, sha256: checksum(target), files: rows.length }
    writeFileSync(join(stage, 'manifest.json'), JSON.stringify(manifest), { flag: 'wx', mode: 0o600 })
    renameSync(stage, join(parent, id))
    return id
  } finally { removeOwned(parent, stage) }
}

export const backup = root => withMaintenance(root, dir => snapshot(dir, 'manual'))

// 升级数据库结构前先拍一份并校验。只读判断版本：新建的空库和已是最新版本的库不备份。
function upgradeSnapshot(dir) {
  const live = join(dir, database)
  if (!existsSync(live)) return null
  const current = readDatabase(dir, sql => sql.prepare('PRAGMA user_version').get().user_version)
  if (current <= 0 || current >= SCHEMA_VERSION) return null
  const id = snapshot(dir, 'upgrade')
  checkBackup(backupPath(dir, id), id)
  return id
}

/** 服务启动前调用：需要升级时先备份，备份失败就抛错，不再打开数据库。 */
export const backupBeforeUpgrade = root => withMaintenance(root, upgradeSnapshot)

export function dailyBackup(root, at = Date.now()) {
  return withMaintenance(root, dir => {
    const id = snapshot(dir, 'auto', at)
    const parent = join(dir, 'backups')
    const oldest = 'auto-' + dateOf(at - 29 * DAY)
    for (const item of readdirSync(parent, { withFileTypes: true })) {
      if (!item.isDirectory() || !autoId.test(item.name) || item.name >= oldest) continue
      const path = join(parent, item.name)
      const meta = join(path, 'manifest.json')
      if (lstatSync(meta, { throwIfNoEntry: false })?.isFile() &&
          JSON.parse(readFileSync(meta, 'utf8')).id === item.name) removeOwned(parent, path)
    }
    return id
  })
}

export function scheduleBackups(db) {
  let timer
  function run() {
    let failed = false
    try { dailyBackup(db.root) } catch (e) {
      failed = true
      console.error('自动备份失败，稍后重试。', e.message)
    }
    const midnight = DAY - (Date.now() + BEIJING) % DAY
    timer = setTimeout(run, failed ? Math.min(midnight, 600_000) : midnight)
    timer.unref?.()
  }
  run()
  return () => clearTimeout(timer)
}

// 若当前数据库本身损坏，或它引用的上传文件已经丢失，保留故障现场供人工检查。
// 权限、空间不足和占用等错误不能降级跳过安全备份。
function protectCurrent(dir) {
  const live = join(dir, database)
  if (!existsSync(live)) return null
  regular(live)
  try { return snapshot(dir, 'safety') } catch (err) {
    const corrupt = err.code === 'ERR_SQLITE_ERROR' && [11, 26].includes(err.errcode)
    if (!(err instanceof InvalidData) && !corrupt) throw err
    const raw = mkdtempSync(join(dir, 'backups', 'damaged-'))
    copyFileSync(live, join(raw, database))
    return basename(raw)
  }
}

export function restore(root, id) {
  return withMaintenance(root, dir => {
    const src = backupPath(dir, id)
    const rows = checkBackup(src, id)
    const stage = mkdtempSync(join(dir, '.stage-'))
    let keepStage = false
    try {
      copyFileSync(join(src, database), join(stage, database))
      checkFiles(src, rows, stage)
      const restored = openDatabase(stage)
      try {
        restored.transaction(() => {
          restored.sql.exec('DELETE FROM sessions; DELETE FROM customer_activations')
          restored.audit('store.restored', id)
        })
      } finally { restored.close() }
      inventory(stage)
      const live = join(dir, database)
      const safety = protectCurrent(dir)
      const raw = safety?.startsWith('damaged-') && join(dir, 'backups', safety)
      if (safety && !raw) {
        const current = new DatabaseSync(regular(live))
        try {
          const { busy } = current.prepare('PRAGMA wal_checkpoint(TRUNCATE)').get()
          if (busy) throw new Error('数据库仍被占用，请停止服务后重试')
        } finally { current.close() }
      }
      // 只在准备、校验及安全备份全部完成后切换，数据库文件最后原子替换。
      const uploads = folder(join(dir, 'uploads'))
      if (!safety && readdirSync(uploads).length) throw new Error('存在未关联数据库的上传文件，请先保留原目录')
      const moved = []
      function move(from, to) {
        renameSync(from, to)
        moved.push([from, to])
      }
      try {
        for (const suffix of ['-wal', '-shm', '-journal']) {
          if (!existsSync(live + suffix)) continue
          if (!raw) throw new Error('数据库仍有活动日志，请停止服务后重试')
          move(regular(live + suffix), join(raw, database + suffix))
        }
        move(uploads, raw ? join(raw, 'uploads') : join(stage, 'previous-uploads'))
        move(join(stage, 'uploads'), uploads)
        renameSync(join(stage, database), live)
      } catch (err) {
        keepStage = true
        for (const [from, to] of moved.reverse()) renameSync(to, from)
        keepStage = false
        throw err
      }
      return safety
    } finally {
      if (!keepStage) removeOwned(dir, stage)
    }
  }, true)
}

async function main([command, id, ...extra]) {
  const root = dataDir()
  const apply = command === 'import-kook' && extra.length === 1 && extra[0] === '--apply'
  const isLegacy = command === 'import-legacy'
  if (extra.length && !apply && !isLegacy) throw new Error('命令参数过多')
  if (command === 'backup' && !id) console.log('备份完成', backup(root))
  else if (command === 'verify') console.log('校验通过', id || '当前数据库', '上传文件数', verify(root, id))
  else if (command === 'restore' && id) {
    const safety = restore(root, id)
    console.log('恢复完成，所有会话已失效。')
    if (safety) console.log(safety.startsWith('damaged-') ? '原库或文件损坏，已保留原始目录' : '恢复前备份', safety)
  } else if (command === 'recover' && id) {
    const { recoverAdmin } = await import('./auth.mjs')
    const password = withMaintenance(root, dir => {
      regular(join(dir, database))
      upgradeSnapshot(dir)
      const db = openDatabase(dir)
      try { return recoverAdmin(db, id) } finally { db.close() }
    }, true)
    console.log('管理员临时密码（登录后请立即修改）', password)
  } else if (command === 'import-kook' && id) {
    // 默认只预览；加 --apply 才写入，写入前先拍一份手动备份。和 recover 一样要求先停服。
    const { readSheet } = await import('./xlsx.mjs')
    const { applyImport, formatPlan, parseMembers, planImport } = await import('./kook-import.mjs')
    const members = parseMembers(readSheet(resolve(id)))
    withMaintenance(root, dir => {
      regular(join(dir, database))
      upgradeSnapshot(dir)
      const db = openDatabase(dir)
      try {
        const plan = planImport(db, members)
        console.log(formatPlan(plan))
        if (!apply) {
          console.log('\n仅预览，未写入。确认无误后加 --apply 执行导入。')
          return
        }
        const backupId = snapshot(dir, 'manual')
        const result = applyImport(db, plan)
        console.log(`\n导入完成：新增员工 ${result.staff}，新增顾客 ${result.customers}，更新顾客 ${result.updated}。导入前备份 ${backupId}`)
      } finally { db.close() }
    }, true)
  } else if (command === 'import-legacy' && id) {
    let legacyApply = false
    let mapPath = ''
    for (let i = 0; i < extra.length; i++) {
      if (extra[i] === '--apply') legacyApply = true
      else if (extra[i] === '--map' && extra[i + 1]) mapPath = extra[++i]
      else throw new Error('未知参数：' + extra[i])
    }
    const aliasMap = mapPath ? JSON.parse(readFileSync(resolve(mapPath), 'utf8')) : {}
    const { applyLegacyImport, formatLegacyPlan, parseLegacyRows, planLegacyImport } = await import('./legacy-import.mjs')
    const targetFile = resolve(id)
    let rawRows
    if (/\.json$/i.test(targetFile)) {
      rawRows = JSON.parse(readFileSync(targetFile, 'utf8'))
    } else if (/\.(?:tsv|txt)$/i.test(targetFile)) {
      rawRows = readFileSync(targetFile, 'utf8').split(/\r?\n/).filter(Boolean).map((line) => line.split('|'))
    } else {
      const { readSheet } = await import('./xlsx.mjs')
      rawRows = readSheet(targetFile)
    }
    const rows = parseLegacyRows(rawRows)
    withMaintenance(root, dir => {
      regular(join(dir, database))
      upgradeSnapshot(dir)
      const db = openDatabase(dir)
      try {
        const plan = planLegacyImport(db, rows, { aliasMap })
        console.log(formatLegacyPlan(plan))
        if (!legacyApply) {
          console.log('\n仅预览，未写入。确认无误后加 --apply 执行导入。')
          return
        }
        const backupId = snapshot(dir, 'manual')
        const result = applyLegacyImport(db, plan)
        console.log(`\n导入完成：匹配更新 ${result.matched} 人，自动补建 ${result.created} 人，生成提现锁定单 ${result.lockedCreated} 笔。导入前备份 ${backupId}`)
      } finally { db.close() }
    }, true)
  } else if (command === 'access' && !id) {
    // 线上访问口令。服务运行时也可以生成，重启线上服务后生效。
    if (!lstatSync(root, { throwIfNoEntry: false })?.isDirectory()) throw new Error('数据目录不存在：' + root)
    const { rotateAccess } = await import('./access.mjs')
    console.log('新的访问口令（只显示这一次，请转交给需要使用后台的员工）：' + rotateAccess(root))
    console.log('重启线上服务后生效。旧口令和所有设备已有的通行凭证同时失效，需要重新输入。')
  } else throw new Error('用法：node server/maintenance.mjs backup | verify [id] | restore <id> | recover <username> | import-kook <xlsx> [--apply] | import-legacy <xlsx|tsv|json> [--map <json>] [--apply] | access')
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.argv.slice(2)).catch(err => {
    console.error('维护操作失败：' + err.message)
    process.exitCode = 1
  })
}
