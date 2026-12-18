import { randomBytes } from 'node:crypto'
import {
  constants, copyFileSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync,
  realpathSync, rmSync, unlinkSync, writeFileSync,
} from 'node:fs'
import { dirname, join, relative, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { makeStaff } from '../src/mock/staff.js'
import { hashPassword } from './auth.mjs'
import { externalDir, openDatabase } from './database.mjs'
import { acquireLock } from './maintenance.mjs'
import { digest, fileName } from './media.mjs'

const database = 'shop.sqlite'

function readOnly(file, read) {
  if (!lstatSync(file).isFile()) throw new Error('数据库文件无效')
  const sql = new DatabaseSync(file, { readOnly: true })
  try {
    sql.exec('PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=5000; BEGIN')
    return read(sql)
  } finally { sql.close() }
}

// 在调用任何会建表、写库的函数之前识别原有目标。绝不把普通店铺改标成内测店。
function alreadyPrepared(file) {
  if (!existsSync(file)) return false
  return readOnly(file, sql => {
    const marker = sql.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='trial_info'").get()
    if (!marker || !sql.prepare('SELECT 1 FROM trial_info WHERE version=1').get()) {
      throw new Error('目标已有非内测数据库，拒绝覆盖')
    }
    if (!sql.prepare('SELECT 1 FROM staff LIMIT 1').get()) throw new Error('内测库缺少员工，请检查原库或从备份恢复')
    return true
  })
}

export function trialStaff(source, boosters) {
  // 只查询这几项，不读取原登录名、密码哈希、头像、个人介绍和联系方式。
  // KOOK 账号随打手一起带过去；内测账号首次登录改密前，KOOK 按钮仍不能操作。
  // 源库可能还是 v3（字段在 doc 里），也可能已升级到 v4（字段是列，专区在 booster_games）。只读，不替源库升级。
  const legacy = source.prepare('PRAGMA user_version').get().user_version < 4
  const find = source.prepare(legacy
    ? "SELECT s.doc->>'name' AS name, s.doc->>'kookId' AS kookId, p.doc->>'$.profile.rank' AS rank, p.doc->>'games' AS games " +
      "FROM staff s JOIN booster_profiles p ON p.staff_id=s.id WHERE s.role='booster' AND s.doc->>'name'=?"
    : 'SELECT s.name, s.kook_id AS kookId, p.rank, ' +
      '(SELECT json_group_array(category_id ORDER BY position) FROM booster_games g WHERE g.staff_id=s.id) AS games ' +
      "FROM staff s JOIN booster_profiles p ON p.staff_id=s.id WHERE s.role='booster' AND s.name=?")
  const records = [
    { username: 'owner', name: '内测管理员', role: 'admin' },
    { username: 'support', name: '内测客服', role: 'cs' },
  ]
  const names = new Set()
  for (const entry of boosters.split(',').filter(Boolean)) {
    const [username, name] = entry.trim().split(/=(.*)/s)
    if (!/^[a-z0-9_]{3,20}$/.test(username) || !name?.trim() || names.has(name) || records.some(s => s.username === username)) {
      throw new Error('内测打手配置应为互不重复的「新账号=原昵称」，多位用英文逗号分隔')
    }
    names.add(name)
    const rows = find.all(name)
    if (rows.length !== 1) throw new Error('源店铺需有且仅有一名打手「' + name + '」')
    const parsed = JSON.parse(rows[0].games)
    if (!Array.isArray(parsed) || parsed.some(g => typeof g !== 'string')) throw new Error('打手专区数据无效')
    const games = [...new Set(parsed)]
    const kookId = /^\d{1,20}$/.test(rows[0].kookId || '') ? { kookId: rows[0].kookId } : {}
    records.push({ username, name, role: 'booster', games, ...kookId, profile: { rank: rows[0].rank || '', gender: '', bio: '', avatar: '' } })
  }
  return records
}

// 限定在当前商品和轮播图中实际引用且归属一致的上传文件，不遍历复制整个 uploads。
function copyImages(source, sourceRoot, db, uploads, created) {
  const image = source.prepare('SELECT mime,sha256,bytes,created_at FROM files WHERE id=? AND purpose=? AND owner=?')
  const put = db.sql.prepare('INSERT INTO files(id,purpose,owner,mime,sha256,bytes,created_at) VALUES(?,?,?,?,?,?,?)')
  const seen = new Set()
  for (const [key, purpose] of [['goods', 'goods'], ['banners', 'banner']]) {
    for (const row of db.load(key)) {
      for (const img of [row.image, ...(row.images || [])]) {
        if (!img?.url?.startsWith('/api/files/') || img.ph) continue
        const id = fileName(img.url.slice('/api/files/'.length))
        const meta = image.get(id, purpose, row.id)
        if (!meta) throw new Error('商品或轮播图缺失或归属不符')
        if (seen.has(id)) continue
        const dir = join(sourceRoot, 'uploads')
        const path = join(dir, id)
        if (!lstatSync(dir).isDirectory() || !lstatSync(path).isFile()) throw new Error('源图片路径无效')
        const bytes = readFileSync(path)
        if (meta.bytes !== bytes.length || meta.sha256 !== digest(bytes)) throw new Error('源图片校验失败')
        const target = join(uploads, id)
        writeFileSync(target, bytes, { flag: 'wx', mode: 0o600 })
        created.push(target)
        put.run(id, purpose, row.id, meta.mime, meta.sha256, meta.bytes, meta.created_at)
        seen.add(id)
      }
    }
  }
}

function populate(source, sourceRoot, db, uploads, created, boosters) {
  const staff = trialStaff(source, boosters)
  const settings = source.prepare("SELECT doc->>'vipThresholds' AS vip,doc->>'vipTags' AS vipTags,doc->>'orderTypes' AS types FROM settings WHERE id=1").get()
  const parsedVipTags = settings.vipTags ? JSON.parse(settings.vipTags) : null
  db.save('settings', {
    ...db.load('settings'), shopName: '三角洲内测店', contact: '',
    notice: '仅供内测，请使用虚拟资料，不要填写真实联系方式或游戏密码，请勿付款。',
    vipThresholds: JSON.parse(settings.vip), orderTypes: JSON.parse(settings.types),
    ...(Array.isArray(parsedVipTags) ? { vipTags: parsedVipTags.map((t) => ({ ...t, roleId: '' })) } : {}),
  })
  db.sql.exec('DELETE FROM goods_options; DELETE FROM goods; DELETE FROM banners; DELETE FROM categories;')
  for (const [table, columns] of [
    ['categories', 'id,position,doc'], ['banners', 'id,position,doc'],
    ['goods', 'id,doc'], ['goods_options', 'goods_id,position,doc'],
  ]) {
    const keys = columns.split(',')
    const put = db.sql.prepare('INSERT INTO ' + table + '(' + columns + ') VALUES(' + keys.map(() => '?').join(',') + ')')
    for (const row of source.prepare('SELECT ' + columns + ' FROM ' + table + ' ORDER BY rowid').all()) {
      put.run(...keys.map(k => row[k]))
    }
  }
  copyImages(source, sourceRoot, db, uploads, created)
  const credentials = []
  const createdAt = Date.now()
  db.save('staff', staff.map((fields, i) => {
    const password = randomBytes(18).toString('base64url')
    const { username, name, role } = fields
    credentials.push({ username, name, role, password })
    const st = makeStaff({ ...fields, id: 's' + (1001 + i), createdAt, mustChangePassword: true }, null, n => randomBytes(n).toString('hex'))
    st.passwordHash = hashPassword(password)
    return st
  }))
  db.sql.exec('CREATE TABLE trial_info(version INTEGER PRIMARY KEY); INSERT INTO trial_info VALUES(1)')
  db.audit('trial.initialized')
  return credentials
}

/** 密码仅通过首次成功返回值交给调用方，后续启动不重新导入，也不改动内测账号。 */
export function prepareTrial({ sourceRoot, root, boosters = '' }) {
  if (!sourceRoot || !root || !relative(resolve(sourceRoot), resolve(root))) throw new Error('内测库不能与源库使用同一目录')
  const source = existsSync(sourceRoot) ? realpathSync(sourceRoot) : resolve(sourceRoot)
  const target = externalDir(root)
  if (!relative(source, target)) throw new Error('内测库不能与源库使用同一目录')
  const file = join(target, database)
  if (alreadyPrepared(file)) return []
  const unlock = acquireLock(target)
  try {
    if (alreadyPrepared(file)) return []
    const uploads = join(target, 'uploads')
    if (!existsSync(uploads)) mkdirSync(uploads, { mode: 0o700 })
    if (!lstatSync(uploads).isDirectory()) throw new Error('内测上传目录无效')
    // 原目录初始化会写入默认商品。先在临时库完成整笔导入，关闭 WAL 后才安装目标库。
    const stage = mkdtempSync(join(target, '.trial-'))
    const created = []
    try {
      const db = openDatabase(stage)
      let result
      try {
        result = readOnly(join(source, database), sql => db.transaction(() => populate(sql, source, db, uploads, created, boosters)))
      } finally { db.close() }
      copyFileSync(join(stage, database), file, constants.COPYFILE_EXCL)
      return result
    } catch (error) {
      for (const path of created) unlinkSync(path)
      throw error
    } finally {
      if (dirname(realpathSync(stage)) === target) rmSync(stage, { recursive: true, maxRetries: 3 })
    }
  } finally { unlock() }
}
