import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { homedir } from 'node:os'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { buildCatalog, DEFAULT_SETTINGS, normalizeRealGoods } from '../src/mock/seed.js'
import { digest, mediaRepository } from './media.mjs'
import { orderRepository } from './orders.mjs'
import { appendAudit } from './audit.mjs'
import { migratePeople } from './people-v4.mjs'
import {
  customerFromRow, insertUser, ledgerInitFromRow, STAFF_SELECT, staffFromRow, updateUser, userFromRow,
  withdrawalFromRow, writeCustomers, writeLedgerInit, writeStaff, writeWithdrawals,
} from './people.mjs'
import { saveCustomers } from '../src/mock/identity.js'
import { backfillOrderSources, captureOrderSource } from './kook-attribution.mjs'
import { readBuyerAvatar, readKookProfiles } from './kook-profiles.mjs'
import { DAY } from '../src/mock/util.js'

export const project = fileURLToPath(new URL('../', import.meta.url))
// 不是 scrypt 格式，密码校验永远不通过。
export const MANAGED_PASSWORD = 'managed!'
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
// v4：人员分层（员工账号 + 打手档案与专区，买家单独一层），字段拆成真正的列。
// v5：顾客名册，关联买家后 KOOK 等级作为 VIP 保底。
// v6：顾客名册记录 KOOK 用户 ID。
// v8：KOOK 新人进服欢迎私信去重记录。
// v9：KOOK 身份组与频道权限自动同步任务队列及执行记录。
// v10：KOOK 服务器看板（成员进出、日活、回流、在线人数采样）和推广渠道。
// v11：统一顾客编号、开通码和订单推广来源快照。
// v12：按已绑定的 KOOK ID 缓存成员资料，与店内用户和员工档案分开存储。
// v13：员工内部手机号与旧系统编号、期初账本和线下提现打款记录。
export const SCHEMA_VERSION = 13
const version = SCHEMA_VERSION

/** hooks 仅供测试：afterSwap 在 v4 换表后调用，用来模拟升级中途失败。 */
export function openDatabase(path = dataDir(), hooks = {}) {
  const root = externalDir(path)
  const sql = new DatabaseSync(join(root, 'shop.sqlite'))
  sql.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=5000; PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA secure_delete=ON;')
  const media = mediaRepository(sql, root)
  let orderHook = null
  let staffHook = null
  const orders = orderRepository(sql, (old, o, now) => {
    if (!old) captureOrderSource(sql, o)
    orderHook?.(old, o, now)
  })
  const customerCounters = () => sql.prepare('SELECT buyer, roster FROM customer_counters').get()
  // 同一请求内的顾客、打手、小家庭等视图共享一次 SQL 查询。不会跨请求缓存绑定关系。
  let profileCache
  function kookProfiles() {
    if (!sql.isTransaction) return readKookProfiles(sql)
    return profileCache ??= readKookProfiles(sql)
  }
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
      profileCache = undefined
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
        return sql.prepare('SELECT * FROM users ORDER BY rowid').all().map(r => ({
          ...userFromRow(r), ...present('familyIds', family.get(r.id)),
        }))
      }
      case 'staff': return sql.prepare(STAFF_SELECT + ' ORDER BY s.rowid').all().map(staffFromRow)
      case 'customers': return sql.prepare('SELECT * FROM customer_roster ORDER BY id').all().map(customerFromRow)
      case 'partners': return sql.prepare('SELECT * FROM partners ORDER BY rowid').all()
        .map(r => ({ from: r.sender, to: r.recipient, accepted: !!r.accepted }))
      case 'ledgerInit': return sql.prepare('SELECT * FROM staff_ledger_init ORDER BY staff_id').all().map(ledgerInitFromRow)
      case 'withdrawals': return sql.prepare('SELECT * FROM withdrawals ORDER BY created_at DESC, rowid DESC').all().map(withdrawalFromRow)
      case 'orders': return orders.load()
      case 'images': return media.images()
      case 'cards': return []
      default: throw new Error('未知数据集合 ' + key)
    }
  }

  function save(key, items) {
    if (key === 'staff' || key === 'customers' || key === 'settings') profileCache = undefined
    if (key === 'orders') return orders.save(items, actor, Date.now())
    if (key === 'images') return media.addReports(items)
    if (key === 'settings') return sql.prepare('INSERT OR REPLACE INTO settings VALUES(1,?)').run(json(items))
    if (key === 'customers') return writeCustomers(sql, items)
    if (key === 'ledgerInit') return writeLedgerInit(sql, items)
    if (key === 'withdrawals') return writeWithdrawals(sql, items)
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
    const loaded = load(key)
    const original = new Map(loaded.map(row => [row.id, json(row)]))
    const prevStaff = key === 'staff' ? new Map(loaded.map(row => [row.id, row])) : null
    for (const row of items) {
      if (original.get(row.id) === json(row)) continue
      if (key === 'users') {
        if (row.avatar) row.avatar = media.save(row.avatar, 'avatar', row.id)
        const { familyIds = [] } = row
        if (!updateUser(sql, row)) {
          // 代客下单时自动建的代管买家：没有可用的登录密码，恢复码也没人知道，所以无法登录商城。
          if (row.managed !== true) throw new Error('用户不存在')
          insertUser(sql, row, MANAGED_PASSWORD, digest(randomBytes(32).toString('hex')))
        }
        sql.prepare('DELETE FROM vip_family WHERE user_id=?').run(row.id)
        const put = sql.prepare('INSERT INTO vip_family VALUES(?,?,?)')
        familyIds.forEach((id, i) => put.run(row.id, id, i))
      } else if (key === 'staff') {
        if (row.profile?.avatar) row.profile.avatar = media.save(row.profile.avatar, 'avatar', row.id)
        writeStaff(sql, row)
        if (staffHook) {
          const saved = sql.prepare(STAFF_SELECT + ' WHERE s.id = ?').get(row.id)
          staffHook(prevStaff.get(row.id) || null, saved ? staffFromRow(saved) : row, actor, Date.now())
        }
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
    // 先在事务外读版本号；每一步在自己的事务里再确认一次，避免重复执行。
    const current = sql.prepare('PRAGMA user_version').get().user_version
    if (current > version) throw new Error('数据库由新版程序创建，请先升级服务')
    if (current < 3) {
      transaction(() => {
        const now = sql.prepare('PRAGMA user_version').get().user_version
        if (now === 0) {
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
        if (now < 2) {
          sql.exec(readFileSync(new URL('audit-v2.sql', import.meta.url), 'utf8'))
          sql.exec('PRAGMA user_version=2')
        }
        if (now < 3) {
          sql.exec(readFileSync(new URL('kook-v3.sql', import.meta.url), 'utf8'))
          sql.exec('PRAGMA user_version=3')
        }
        if (now === 0) audit('store.initialized')
      })
    }
    if (current < 4) {
      // 重建人员表要在事务外关闭外键检查（事务内设置无效），全部校验通过后才提交。
      sql.exec('PRAGMA foreign_keys=OFF')
      try {
        transaction(() => {
          if (sql.prepare('PRAGMA user_version').get().user_version >= 4) return
          migratePeople(sql, hooks)
          sql.exec('PRAGMA user_version=4')
        })
      } finally {
        sql.exec('PRAGMA foreign_keys=ON')
      }
      if (sql.prepare('PRAGMA foreign_keys').get().foreign_keys !== 1) throw new Error('外键检查未能恢复')
    }
    if (current < 5) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 5) return
        sql.exec(readFileSync(new URL('roster-v5.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=5')
      })
    }
    if (current < 6) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 6) return
        sql.exec(readFileSync(new URL('roster-v6.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=6')
      })
    }
    if (current < 7) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 7) return
        const before = sql.prepare('SELECT count(*) AS n FROM order_details').get().n
        sql.exec(readFileSync(new URL('order-v7.sql', import.meta.url), 'utf8'))
        if (sql.prepare('SELECT count(*) AS n FROM order_details').get().n !== before) throw new Error('订单资料迁移后条数不一致')
        sql.exec('PRAGMA user_version=7')
      })
    }
    if (current < 8) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 8) return
        sql.exec(readFileSync(new URL('kook-welcome-v8.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=8')
      })
    }
    if (current < 9) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 9) return
        sql.exec(readFileSync(new URL('kook-role-v9.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=9')
      })
    }
    if (current < 10) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 10) return
        sql.exec(readFileSync(new URL('kook-stats-v10.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=10')
      })
    }
    if (current < 11) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 11) return
        // 早期并行分支的 v10 可能只建了看板，缺失 v9 队列或邀请表。
        const migrate = file => sql.exec(readFileSync(new URL(file, import.meta.url), 'utf8'))
        migrate('kook-role-v9.sql')
        migrate('kook-stats-v10.sql')
        const before = load('customers')
        migrate('customer-v11.sql')
        saveCustomers({ load, save, customerCounters }, before)
        migrate('kook-attribution-v11.sql')
        backfillOrderSources(sql)
        if (sql.prepare('PRAGMA foreign_key_check').get() || load('customers').length !== before.length) {
          throw new Error('顾客档案迁移校验失败')
        }
        sql.exec('PRAGMA user_version=11')
      })
    }
    if (current < 12) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 12) return
        sql.exec(readFileSync(new URL('kook-profiles-v12.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=12')
      })
    }
    if (current < 13) {
      transaction(() => {
        if (sql.prepare('PRAGMA user_version').get().user_version >= 13) return
        const cols = new Set(sql.prepare('PRAGMA table_info(staff)').all().map(c => c.name))
        if (!cols.has('phone')) {
          sql.exec("ALTER TABLE staff ADD COLUMN phone TEXT NOT NULL DEFAULT '' CHECK(phone = '' OR (length(phone) = 11 AND phone GLOB '1[3-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]'))")
        }
        if (!cols.has('legacy_id')) {
          sql.exec("ALTER TABLE staff ADD COLUMN legacy_id TEXT CHECK(legacy_id IS NULL OR legacy_id <> '')")
        }
        sql.exec(readFileSync(new URL('withdrawals-v13.sql', import.meta.url), 'utf8'))
        sql.exec('PRAGMA user_version=13')
      })
    }
  } catch (error) { sql.close(); throw error }
  return {
    root, sql, media, load, save, transaction, audit, customerCounters,
    kookProfiles,
    kookAvatarForBuyer: id => readBuyerAvatar(sql, id),
    usage() { return sql.prepare('SELECT page_count * page_size AS bytes FROM pragma_page_count(), pragma_page_size()').get().bytes },
    identify(value) { actor = value },
    // 订单和员工写入后的同步钩子，由 KOOK 机器人在启动时注册。
    setOrderHook(fn) { orderHook = fn },
    setStaffHook(fn) { staffHook = fn },
    close() { sql.close() },
  }
}
