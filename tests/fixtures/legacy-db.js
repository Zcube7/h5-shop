// 用旧版建表语句造真正的旧库（v1 只有 schema.sql，v3 再加 audit-v2 和 kook-v3），检验实际升级路径。
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { DEFAULT_SETTINGS } from '../../src/mock/seed.js'

const ddl = name => readFileSync(new URL('../../server/' + name, import.meta.url), 'utf8')

export function legacyDatabase(root, version = 3, fill = () => {}) {
  mkdirSync(join(root, 'uploads'), { recursive: true, mode: 0o700 })
  const sql = new DatabaseSync(join(root, 'shop.sqlite'))
  try {
    sql.exec(ddl('schema.sql'))
    if (version >= 2) sql.exec(ddl('audit-v2.sql'))
    if (version >= 3) sql.exec(ddl('kook-v3.sql'))
    sql.prepare('INSERT INTO settings VALUES(1,?)').run(JSON.stringify(DEFAULT_SETTINGS))
    fill(legacyWriter(sql))
    sql.exec('PRAGMA user_version=' + version)
  } finally { sql.close() }
}

// 按 v3 的存储格式写入：员工 doc + 档案 doc，买家 doc，订单 doc + 详情。
function legacyWriter(sql) {
  return {
    sql,
    category(id, name, position = 0) {
      sql.prepare('INSERT INTO categories VALUES(?,?,?)').run(id, position, JSON.stringify({ id, name, label: name, visible: true }))
    },
    staff(doc, { passwordHash = 'hash-' + doc.id, profile } = {}) {
      sql.prepare('INSERT INTO staff(id,doc,password_hash) VALUES(?,?,?)').run(doc.id, JSON.stringify(doc), passwordHash)
      if (profile !== null) {
        sql.prepare('INSERT INTO booster_profiles VALUES(?,?)').run(doc.id, JSON.stringify(profile || { games: [], online: false, maxActive: 3 }))
      }
    },
    user(doc, { passwordHash = 'pw-' + doc.id, recoveryHash = 'rc-' + doc.id } = {}) {
      sql.prepare('INSERT INTO users(id,doc,password_hash,recovery_hash) VALUES(?,?,?,?)').run(doc.id, JSON.stringify(doc), passwordHash, recoveryHash)
    },
    order(doc, assigned = []) {
      sql.prepare('INSERT INTO orders(id,doc,version) VALUES(?,?,1)').run(doc.id, JSON.stringify({ amount: 1000, createdAt: 1, ...doc }))
      sql.prepare("INSERT INTO order_details VALUES(?, 'qq', '', '', NULL, '[]', '')").run(doc.id)
      for (const staffId of assigned) {
        sql.prepare('INSERT INTO order_assignments(order_id,staff_id,round,dispatched_at,accepted,share) VALUES(?,?,1,1,1,0)').run(doc.id, staffId)
      }
    },
  }
}

const base = (id, role, extra = {}) => ({
  id, username: id, name: '员工' + id, role, status: 'active', contact: '', createdAt: 1000, lastLoginAt: null, mustChangePassword: false, ...extra,
})

/** 一份覆盖各种情况的 v3 样例：转岗员工、占位档案、未开通登录、重复专区、未知字段、小家庭和各种订单。 */
export function sampleV3(w) {
  w.category('g1', '机密', 0)
  w.category('g2', '绝密', 1)
  w.staff(base('s1', 'admin', { kookId: '900001', name: '店长' }))
  w.staff(base('s2', 'cs', { name: '客服甲' }))
  // 打手转客服：v3 清空了专区，但头像、等级、简介还留在档案里。
  w.staff(base('s3', 'cs', { name: '转岗客服' }), {
    profile: { games: [], online: false, maxActive: 3, profile: { gender: 'female', rank: 'PRO', bio: '曾是打手', avatar: '' } },
  })
  w.staff(base('b1', 'booster', { name: '夜神' }), {
    profile: { games: ['g1', 'g2', 'g1'], online: true, maxActive: 2, profile: { gender: 'male', rank: '魔王', bio: '主玩机密', avatar: '' } },
  })
  // 选人页创建、尚未开通登录的打手，并带一个旧版未知字段。
  w.staff(base('b2', 'booster', { name: '凉月', legacyFlag: 'keep-me' }), {
    passwordHash: null,
    profile: { games: ['g2'], online: false, maxActive: 3, profile: { gender: '', rank: '', bio: '', avatar: '' } },
  })
  w.staff(base('b3', 'booster', { name: '停用打手', status: 'disabled' }), {
    profile: { games: [], online: false, maxActive: 3, profile: { gender: '', rank: '技术A', bio: '', avatar: '' } },
  })
  w.user({ id: '20001', username: 'buyer_a', nickname: '买家甲', avatarColor: '#ee4180', phone: '13800000000', email: '', bio: '', joinedAt: 2000, status: 'active', adminRemark: '老客', birthday: '02-29', familyLockedAt: 5000, familyLockedCount: 2, note2: 'legacy' })
  w.user({ id: '20002', username: 'buyer_b', nickname: '买家乙', avatarColor: '#1989fa', phone: '', email: '', bio: '', joinedAt: 3000, status: 'disabled', adminRemark: '' })
  w.sql.prepare('INSERT INTO vip_family VALUES(?,?,?)').run('20001', 'b1', 0)
  w.sql.prepare('INSERT INTO vip_family VALUES(?,?,?)').run('20001', 'b2', 1)
  w.sql.prepare('INSERT INTO partners VALUES(?,?,1)').run('b1', 'b2')
  // b1 手上：服务中一单、服务中申请售后一单；已完成后申请售后的不占名额。
  w.order({ id: 'o1', userId: '20001', status: 'serving', csId: 's2' }, ['b1'])
  w.order({ id: 'o2', userId: '20001', status: 'refunding', refundFrom: 'serving', csId: 's1' }, ['b1'])
  w.order({ id: 'o3', userId: '20002', status: 'refunding', refundFrom: 'completed', csId: 's2' }, ['b1'])
  w.order({ id: 'o4', userId: '20002', status: 'dispatching', csId: '' })
}
