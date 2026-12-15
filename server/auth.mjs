import { randomBytes, scryptSync, timingSafeEqual } from 'node:crypto'
import { ApiError } from '../src/api/errors.js'
import { DEFAULT_PROFILE } from '../src/mock/demo.js'
import { makeStaff, SESSION_MS } from '../src/mock/staff.js'
import { fail, textLen, trimStr } from '../src/mock/util.js'
import { digest } from './media.mjs'
import { checkCredential } from './audit.mjs'

const randomHex = n => randomBytes(n).toString('hex')
const normalize = value => trimStr(value).toLowerCase()
const fields = ({ id, username, nickname }) => ({ id, username, nickname })

function derive(password, salt) {
  return scryptSync(password, salt, 32, { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 })
}
export function hashPassword(password) {
  if (typeof password !== 'string' || !/^\S{8,64}$/u.test(password)) fail(400, '密码需要 8～64 位，不能包含空白字符')
  const salt = randomHex(16)
  return ['scrypt-v1', salt, derive(password, salt).toString('hex')].join('$')
}

export function valid(password, encoded) {
  if (typeof password !== 'string' || password.length > 128) return false
  const [format, salt, hash] = (encoded || '').split('$')
  // 账号不存在时也做相同工作。
  const actual = derive(password, salt || '0'.repeat(32))
  return format === 'scrypt-v1' && timingSafeEqual(actual, Buffer.from(hash, 'hex'))
}

function confirm(value, repeated) {
  if (!value || value !== repeated) fail(400, '两次输入的密码不一致')
}

function revoke(db, realm, id) {
  db.sql.prepare('DELETE FROM sessions WHERE realm=? AND subject=?').run(realm, id)
}

export function recoverAdmin(db, username) {
  return db.transaction(() => {
    const staff = db.load('staff')
    const admin = staff.find(s => s.username === normalize(username) && s.role === 'admin' && s.status === 'active')
    if (!admin) fail(404, '找不到已启用的管理员')
    const password = randomHex(12)
    admin.passwordHash = hashPassword(password)
    admin.mustChangePassword = true
    db.save('staff', staff)
    revoke(db, 'staff', admin.id)
    db.identify('local')
    db.audit('admin.recover', admin.id)
    return password
  })
}

export function createAuth(db, ctx, meView) {
  const { sql } = db
  ctx.hashPassword = hashPassword
  ctx.revokeStaff = id => revoke(db, 'staff', id)

  function lookup(realm, cookies) {
    const token = cookies['shop_' + realm]
    if (!token) return null
    const r = sql.prepare('SELECT subject FROM sessions WHERE digest=? AND realm=? AND expires>?')
      .get(digest(token), realm, Date.now())
    if (!r) return null
    if (realm === 'staff') return db.load('staff').find(st => st.id === r.subject && st.status === 'active') || null
    const user = sql.prepare('SELECT doc FROM users WHERE id=?').get(r.subject)
    return user && JSON.parse(user.doc)
  }

  function session(meta, subject) {
    const { realm, cookies } = meta
    const name = 'shop_' + realm
    const now = Date.now()
    sql.prepare('DELETE FROM sessions WHERE digest=? OR expires<=?').run(digest(cookies[name] || ''), now)
    const token = subject ? randomHex(32) : ''
    if (subject) {
      sql.prepare('INSERT INTO sessions VALUES(?,?,?,?)').run(digest(token), realm, subject, now + SESSION_MS)
      db.identify(realm + ':' + subject)
    }
    meta.cookie = name + '=' + token + '; Path=/api; HttpOnly; SameSite=Strict; Max-Age=' + (subject ? SESSION_MS / 1000 : 0)
  }

  function signIn(st, meta) {
    st.lastLoginAt = Date.now()
    db.save('staff', [st])
    session(meta, st.id)
    return meView({}, { me: st })
  }
  const needSetup = () => !sql.prepare('SELECT 1 FROM staff LIMIT 1').get()
  const userRow = username => sql.prepare('SELECT * FROM users WHERE username=?').get(normalize(username))
  const byId = id => sql.prepare('SELECT * FROM users WHERE id=?').get(id)
  const logout = (_, m) => { session(m, null); return true }
  const routes = {
    'GET /admin/setup': () => ({ required: needSetup() }),
    'POST /admin/setup': (d, m) => {
      if (!needSetup()) fail(409, '已完成管理员初始化')
      const username = normalize(d.username)
      const name = trimStr(d.name)
      if (!/^[a-z0-9_]{3,20}$/.test(username)) fail(400, '员工账号需用 3～20 位英文字母、数字或下划线')
      if (!name || textLen(name) > 8) fail(400, '请填写 1～8 字姓名')
      confirm(d.password, d.confirmPassword)
      const st = makeStaff({ id: 's1001', username, name, role: 'admin', createdAt: Date.now() }, null, ctx.randStr)
      st.passwordHash = hashPassword(d.password)
      st.mustChangePassword = false
      return signIn(st, m)
    },
    'POST /admin/login': (d, m) => {
      const username = normalize(d.username)
      const st = db.load('staff').find(s => s.username === username)
      checkCredential(sql, 'staff', st, username, () => valid(d.password, st?.passwordHash),
        st?.passwordHash ? '员工登录密码错误' : '尚未开通员工登录')
      if (st.status !== 'active') {
        const error = new ApiError(403, '账号已停用，请联系管理员')
        error.attempt = { realm: 'staff', subject: st.id, reason: '员工账号已停用' }
        throw error
      }
      return signIn(st, m)
    },
    'POST /admin/logout': logout,
    'POST /admin/me/password': (d, m) => {
      const st = m.me
      checkCredential(sql, 'staff', st, st.username, () => valid(d.oldPassword, st.passwordHash),
        st.mustChangePassword ? '首次改密时临时密码错误' : '员工原密码错误')
      if (d.oldPassword === d.newPassword) fail(400, '新密码不能与原密码相同')
      st.passwordHash = hashPassword(d.newPassword)
      st.mustChangePassword = false
      ctx.revokeStaff(st.id)
      return signIn(st, m)
    },
    'GET /auth/me': (_, m) => m.buyer ? fields(m.buyer) : null,
    'POST /auth/register': (d, m) => {
      const nickname = trimStr(d.username)
      if (!/^[a-zA-Z0-9_\u4e00-\u9fff]{3,12}$/.test(nickname)) fail(400, '用户名需用 3～12 位中文、英文字母、数字或下划线')
      const username = normalize(nickname)
      confirm(d.password, d.confirmPassword)
      if (userRow(username)) fail(409, '用户名已被使用')
      const id = String(sql.prepare('SELECT coalesce(max(CAST(id AS INTEGER)),20000)+1 AS id FROM users').get().id)
      const buyer = { ...DEFAULT_PROFILE, id, username, nickname, joinedAt: Date.now() }
      const recoveryCode = randomHex(16)
      sql.prepare('INSERT INTO users(id,doc,password_hash,recovery_hash) VALUES(?,?,?,?)')
        .run(id, JSON.stringify(buyer), hashPassword(d.password), digest(recoveryCode))
      session(m, id)
      return { ...fields(buyer), recoveryCode }
    },
    'POST /auth/login': (d, m) => {
      const row = userRow(d.username)
      checkCredential(sql, 'buyer', row, normalize(d.username), () => valid(d.password, row?.password_hash), '买家登录密码错误')
      session(m, row.id)
      return fields(JSON.parse(row.doc))
    },
    'POST /auth/logout': logout,
    'POST /auth/password': (d, m) => {
      const row = byId(m.userId)
      checkCredential(sql, 'buyer', row, row.username, () => valid(d.oldPassword, row.password_hash), '买家原密码错误')
      confirm(d.newPassword, d.confirmPassword)
      if (d.oldPassword === d.newPassword) fail(400, '新密码不能与原密码相同')
      sql.prepare('UPDATE users SET password_hash=? WHERE id=?').run(hashPassword(d.newPassword), row.id)
      revoke(db, 'buyer', row.id)
      session(m, row.id)
      return fields(m.buyer)
    },
    'POST /auth/recovery-code': (d, m) => {
      const row = byId(m.userId)
      checkCredential(sql, 'buyer', row, row.username, () => valid(d.password, row.password_hash), '更换恢复码时密码错误')
      const recoveryCode = randomHex(16)
      sql.prepare('UPDATE users SET recovery_hash=? WHERE id=?').run(digest(recoveryCode), row.id)
      return { recoveryCode }
    },
    'POST /auth/recover': (d, m) => {
      const row = userRow(d.username)
      const code = normalize(d.recoveryCode)
      checkCredential(sql, 'recover', row, normalize(d.username), () => row && /^[0-9a-f]{32}$/.test(code)
        && timingSafeEqual(Buffer.from(row.recovery_hash), Buffer.from(digest(code))), '恢复码错误或已失效')
      confirm(d.newPassword, d.confirmPassword)
      const recoveryCode = randomHex(16)
      sql.prepare('UPDATE users SET password_hash=?,recovery_hash=? WHERE id=?')
        .run(hashPassword(d.newPassword), digest(recoveryCode), row.id)
      revoke(db, 'buyer', row.id)
      db.identify('buyer:' + row.id)
      return { recoveryCode }
    },
  }
  return { routes, lookup }
}
