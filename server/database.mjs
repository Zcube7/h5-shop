import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { buildCatalog, DEFAULT_SETTINGS, normalizeRealGoods } from '../src/mock/seed.js'
import { mediaRepository } from './media.mjs'
import { orderRepository } from './orders.mjs'
import { appendAudit } from './audit.mjs'
import { DAY } from '../src/mock/util.js'

export const project = fileURLToPath(new URL('../', import.meta.url))
export const dataDir = () => resolve(process.env.SHOP_DATA_DIR || join(process.env.LOCALAPPDATA || homedir(), 'Zcube7', 'h5-shop'))
const insideProject = rel => !isAbsolute(rel) && rel !== '..' && !rel.startsWith('..' + sep)
export function externalDir(path) {
  const rel = relative(realpathSync(project), resolve(path))
  if (insideProject(rel)) throw new Error('数据目录必须在项目目录之外')
  mkdirSync(path, { recursive: true, mode: 0o700 })
  const root = realpathSync(path)
  const actual = relative(realpathSync(project), root)
  if (insideProject(actual)) throw new Error('不允许将数据保存至源码或静态目录')
  return root
}

const json = JSON.stringify
const readDoc = row => JSON.parse(row.doc)
const present = (field, value) => value === undefined ? {} : { [field]: value }
const version = 3

export function openDatabase(path = dataDir()) {
  const root = externalDir(path)
  const sql = new DatabaseSync(join(root, 'shop.sqlite'))
  sql.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;')
  const media = mediaRepository(sql, root)
  let orderHook = null
  const orders = orderRepository(sql, (old, o, now) => orderHook?.(old, o, now))
  let actor = 'system'

  // 同步事务期间不进行网络调用或等待。所有相关数据表、审计和幂等记录一起提交。
  function transaction(fn, write = true) {
    sql.exec(write ? 'BEGIN IMMEDIATE' : 'BEGIN')
    try {
      const result = fn()
      if (result?.then) throw new Error('事务不能跨越异步边界')
      sql.exec('COMMIT')
      media.finish(true)
      return result
    } catch (error) {
      try { sql.exec('ROLLBACK') } finally { media.finish(false) }
      throw error
    } finally {
      actor = 'system'
    }
  }

  function load(key) {
    switch (key) {
      case 'settings': return readDoc(sql.prepare('SELECT doc FROM settings WHERE id=1').get())
      case 'categories':
      case 'banners': return sql.prepare('SELECT doc FROM ' + key + ' ORDER BY position').all().map(readDoc)
      case 'goods': {
        const options = new Map()
        for (const r of sql.prepare('SELECT goods_id,doc FROM goods_options ORDER BY goods_id,position').all()) {
          if (!options.has(r.goods_id)) options.set(r.goods_id, [])
          options.get(r.goods_id).push(readDoc(r))
        }
        return sql.prepare('SELECT id,doc FROM goods ORDER BY rowid').all().map(r => ({
          ...readDoc(r), ...present('options', options.get(r.id)),
        }))
      }
      case 'users': {
        const family = new Map()
        for (const r of sql.prepare('SELECT * FROM vip_family ORDER BY user_id,position').all()) {
          if (!family.has(r.user_id)) family.set(r.user_id, [])
          family.get(r.user_id).push(r.staff_id)
        }
        return sql.prepare('SELECT id,doc FROM users').all().map(r => ({
          ...readDoc(r), ...present('familyIds', family.get(r.id)),
        }))
      }
      case 'staff': return sql.prepare('SELECT s.doc,s.password_hash,p.doc AS profile FROM staff s LEFT JOIN booster_profiles p ON p.staff_id=s.id').all()
        .map(row => ({ ...readDoc(row), passwordHash: row.password_hash, ...JSON.parse(row.profile || '{}') }))
      case 'partners': return sql.prepare('SELECT * FROM partners ORDER BY rowid').all()
        .map(r => ({ from: r.sender, to: r.recipient, accepted: !!r.accepted }))
      case 'orders': return orders.load()
      case 'images': return media.images()
      case 'cards': return []
      default: throw new Error('未知数据集合 ' + key)
    }
  }

  function save(key, items) {
    if (key === 'orders') return orders.save(items, actor, Date.now())
    if (key === 'images') return media.addReports(items)
    if (key === 'settings') return sql.prepare('INSERT OR REPLACE INTO settings VALUES(1,?)').run(json(items))
    if (key === 'partners') {
      sql.exec('DELETE FROM partners')
      const put = sql.prepare('INSERT INTO partners VALUES(?,?,?)')
      for (const link of items) put.run(link.from, link.to, Number(link.accepted))
      return
    }
    if (key === 'categories' || key === 'banners') {
      sql.exec('DELETE FROM ' + key)
      const put = sql.prepare('INSERT INTO ' + key + ' VALUES(?,?,?)')
      items.forEach((row, i) => {
        if (row.image?.url && !row.image.ph) row.image.url = media.save(row.image.url, 'banner', row.id)
        put.run(row.id, i, json(row))
      })
      return
    }
    const original = new Map(load(key).map(row => [row.id, json(row)]))
    for (const row of items) {
      if (original.get(row.id) === json(row)) continue
      if (key === 'users') {
        if (row.avatar) row.avatar = media.save(row.avatar, 'avatar', row.id)
        const { familyIds = [], ...doc } = row
        if (!sql.prepare('UPDATE users SET doc=? WHERE id=?').run(json(doc), row.id).changes) throw new Error('用户不存在')
        sql.prepare('DELETE FROM vip_family WHERE user_id=?').run(row.id)
        const put = sql.prepare('INSERT INTO vip_family VALUES(?,?,?)')
        familyIds.forEach((id, i) => put.run(row.id, id, i))
      } else if (key === 'staff') {
        const { passwordHash, salt, games, online, maxActive, profile, ...doc } = row
        if (profile?.avatar) profile.avatar = media.save(profile.avatar, 'avatar', row.id)
        sql.prepare('INSERT INTO staff(id,doc,password_hash) VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc,password_hash=excluded.password_hash')
          .run(row.id, json(doc), passwordHash ?? null)
        sql.prepare('INSERT OR REPLACE INTO booster_profiles VALUES(?,?)').run(row.id, json({ games, online, maxActive, profile }))
      } else if (key === 'goods') {
        for (const img of [row.image, ...(row.images || [])]) {
          if (img?.url && !img.ph) img.url = media.save(img.url, 'goods', row.id)
        }
        const { options = [], ...doc } = row
        sql.prepare('INSERT INTO goods(id,doc) VALUES(?,?) ON CONFLICT(id) DO UPDATE SET doc=excluded.doc').run(row.id, json(doc))
        sql.prepare('DELETE FROM goods_options WHERE goods_id=?').run(row.id)
        const put = sql.prepare('INSERT INTO goods_options(goods_id,position,doc) VALUES(?,?,?)')
        options.forEach((opt, i) => put.run(row.id, i, json(opt)))
      } else throw new Error('不支持保存 ' + key)
    }
  }

  function audit(action, target = null, outcome = 200, error) {
    appendAudit(sql, { actor, action, target, outcome, error })
  }
  try {
    transaction(() => {
      const current = sql.prepare('PRAGMA user_version').get().user_version
      if (current > version) throw new Error('数据库由新版程序创建，请先升级服务')
      if (current === 0) {
        sql.exec(readFileSync(new URL('schema.sql', import.meta.url), 'utf8'))
        const { categories, banners, goods } = buildCatalog(Date.now() - 200 * DAY)
        save('categories', categories)
        save('banners', banners)
        for (const g of goods) {
          if (g.poster && !g.deliver.form?.length) g.deliver.form = [{ label: '游戏区服', required: false, visible: 'booster' }]
          normalizeRealGoods(g)
        }
        save('goods', goods)
        save('settings', { ...DEFAULT_SETTINGS, contact: '', notice: '陪玩服务由客服在平台外收款。请勿填写游戏密码。' })
      }
      if (current < 2) {
        sql.exec(readFileSync(new URL('audit-v2.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=2')
      }
      if (current < 3) {
        sql.exec(readFileSync(new URL('kook-v3.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=3')
      }
      if (current === 0) audit('store.initialized')
    })
  } catch (error) { sql.close(); throw error }
  return {
    root, sql, media, load, save, transaction, audit,
    usage() { return sql.prepare('SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()').get().bytes },
    identify(value) { actor = value },
    // 订单写入后的同步钩子，由 KOOK 机器人在启动时注册。
    setOrderHook(fn) { orderHook = fn },
    close() { sql.close() },
  }
}
