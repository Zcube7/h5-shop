// 人员表（v4）与业务层记录之间的转换。业务层的数据形状保持不变：
// 员工仍是扁平对象（打手字段对非打手给默认值），买家仍是资料对象；数据库里每个字段都是真正的列。

const json = JSON.stringify
const blank = value => value == null || value === ''

export const STAFF_SELECT = `SELECT s.*, p.staff_id AS profile_id, p.online, p.max_active, p.rank, p.gender, p.bio, p.avatar,
  (SELECT json_group_array(category_id ORDER BY position) FROM booster_games g WHERE g.staff_id = s.id) AS games
FROM staff s LEFT JOIN booster_profiles p ON p.staff_id = s.id`

export function staffFromRow(r) {
  const booster = r.role === 'booster' && r.profile_id != null
  // 非打手不展示打手资料；转回打手时由存储层从归档恢复。
  const profile = booster
    ? { gender: r.gender, rank: r.rank, bio: r.bio, avatar: r.avatar }
    : r.booster_archive ? JSON.parse(r.booster_archive) : null
  return {
    ...JSON.parse(r.extra),
    id: r.id,
    username: r.username,
    name: r.name,
    role: r.role,
    status: r.status,
    employeeNo: r.employee_no ?? '',
    phone: r.phone ?? '',
    ...(r.legacy_id != null && { legacyId: r.legacy_id }),
    internalNote: r.internal_note,
    contact: r.contact,
    ...(r.kook_id != null && { kookId: r.kook_id }),
    games: booster ? JSON.parse(r.games) : [],
    maxActive: booster ? r.max_active : 3,
    online: booster ? !!r.online : false,
    createdAt: r.created_at,
    lastLoginAt: r.last_login_at ?? null,
    mustChangePassword: !!r.must_change_password,
    passwordHash: r.password_hash ?? null,
    ...(profile && { profile }),
  }
}

/** 保存一名员工。转岗顺序：离开打手时先删现役档案（专区级联清除）再改角色；成为打手时先改角色再写档案。 */
export function writeStaff(sql, row) {
  const {
    id, username, name, role, status, employeeNo, phone, legacyId, contact, kookId, internalNote, mustChangePassword, createdAt, lastLoginAt,
    passwordHash, salt, games = [], online, maxActive, profile, ...extra
  } = row
  const booster = role === 'booster'
  if (!booster) sql.prepare('DELETE FROM booster_profiles WHERE staff_id = ?').run(id)
  sql.prepare(`INSERT INTO staff(id, username, name, role, status, employee_no, phone, legacy_id, contact, kook_id, internal_note, password_hash,
      must_change_password, created_at, last_login_at, booster_archive, extra) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET username = excluded.username, name = excluded.name, role = excluded.role,
      status = excluded.status, employee_no = excluded.employee_no, phone = excluded.phone, legacy_id = excluded.legacy_id,
      contact = excluded.contact, kook_id = excluded.kook_id,
      internal_note = excluded.internal_note, password_hash = excluded.password_hash,
      must_change_password = excluded.must_change_password, created_at = excluded.created_at,
      last_login_at = excluded.last_login_at, booster_archive = excluded.booster_archive, extra = excluded.extra`)
    .run(id, username, name ?? '', role, status ?? 'active', blank(employeeNo) ? null : String(employeeNo).trim().toUpperCase(),
      String(phone ?? '').trim(), blank(legacyId) ? null : String(legacyId).trim(),
      contact ?? '', blank(kookId) ? null : String(kookId), internalNote ?? '', passwordHash ?? null,
      mustChangePassword ? 1 : 0, createdAt ?? 0, lastLoginAt ?? null,
      !booster && profile ? json(profile) : null, json(extra))
  if (!booster) return
  const p = profile || {}
  sql.prepare(`INSERT INTO booster_profiles(staff_id, online, max_active, rank, gender, bio, avatar) VALUES(?,?,?,?,?,?,?)
    ON CONFLICT(staff_id) DO UPDATE SET online = excluded.online, max_active = excluded.max_active, rank = excluded.rank,
      gender = excluded.gender, bio = excluded.bio, avatar = excluded.avatar`)
    .run(id, online ? 1 : 0, maxActive ?? 3, p.rank ?? '', p.gender ?? '', p.bio ?? '', p.avatar ?? '')
  sql.prepare('DELETE FROM booster_games WHERE staff_id = ?').run(id)
  const put = sql.prepare('INSERT INTO booster_games(staff_id, category_id, position) VALUES(?,?,?)')
  ;[...new Set(games)].forEach((category, i) => put.run(id, category, i))
}

export function userFromRow(r) {
  return {
    ...JSON.parse(r.extra),
    id: r.id,
    username: r.username,
    nickname: r.nickname,
    avatarColor: r.avatar_color,
    ...(r.avatar && { avatar: r.avatar }),
    phone: r.phone,
    email: r.email,
    bio: r.bio,
    ...(r.birthday && { birthday: r.birthday }),
    joinedAt: r.joined_at,
    status: r.status,
    adminRemark: r.admin_remark,
    vipFloor: r.vip_floor ?? 0,
    ...(r.family_locked_at != null && { familyLockedAt: r.family_locked_at }),
    ...(r.family_locked_count != null && { familyLockedCount: r.family_locked_count }),
  }
}

function userColumns(user) {
  const {
    id, username, nickname, avatarColor, avatar, phone, email, bio, birthday, status, adminRemark, joinedAt,
    familyLockedAt, familyLockedCount, familyIds, vipFloor, ...extra
  } = user
  return [username, nickname ?? '', avatarColor ?? '', avatar ?? '', phone ?? '', email ?? '', bio ?? '',
    blank(birthday) ? null : birthday, status ?? 'active', adminRemark ?? '', joinedAt ?? 0,
    familyLockedAt ?? null, familyLockedCount ?? null, vipFloor ?? 0, json(extra)]
}

/** 买家注册：账号、资料和两种哈希一起写入。 */
export function insertUser(sql, user, passwordHash, recoveryHash) {
  sql.prepare(`INSERT INTO users(id, username, nickname, avatar_color, avatar, phone, email, bio, birthday, status, admin_remark,
      joined_at, family_locked_at, family_locked_count, vip_floor, extra, password_hash, recovery_hash) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`)
    .run(user.id, ...userColumns(user), passwordHash, recoveryHash)
}

/** 后台或业务层改资料：只改资料列，不碰密码和恢复码。返回是否找到该买家。 */
export function updateUser(sql, user) {
  return sql.prepare(`UPDATE users SET username = ?, nickname = ?, avatar_color = ?, avatar = ?, phone = ?, email = ?, bio = ?,
      birthday = ?, status = ?, admin_remark = ?, joined_at = ?, family_locked_at = ?, family_locked_count = ?, vip_floor = ?,
      extra = ? WHERE id = ?`).run(...userColumns(user), user.id).changes > 0
}

// 顾客名册（v5）。业务层记录：{ id, kookName, kookTag, vipFloor, userId, note, source, createdAt, updatedAt }
export function customerFromRow(r) {
  return {
    id: r.id, kookName: r.kook_name, kookTag: r.kook_tag, vipFloor: r.vip_floor, userId: r.user_id ?? '', kookId: r.kook_id ?? '',
    note: r.note, source: r.source, createdAt: r.created_at, updatedAt: r.updated_at,
  }
}

/** 整份名册写回：名单外的删除，其余按编号新增或更新。先清掉要换人的关联，避免同一买家短暂关联两条。 */
export function writeCustomers(sql, list) {
  const keep = new Set(list.map(c => c.id))
  for (const { id } of sql.prepare('SELECT id FROM customer_roster').all()) {
    if (!keep.has(id)) sql.prepare('DELETE FROM customer_roster WHERE id = ?').run(id)
  }
  // 关联买家、KOOK ID 都是唯一的：要变的先腾出来，避免两条之间互换时短暂冲突。
  const current = new Map(sql.prepare('SELECT id, user_id, kook_id FROM customer_roster').all().map(r => [r.id, r]))
  for (const c of list) {
    const old = current.get(c.id)
    if (!old) continue
    if ((old.user_id ?? '') !== (c.userId || '')) sql.prepare('UPDATE customer_roster SET user_id = NULL WHERE id = ?').run(c.id)
    if ((old.kook_id ?? '') !== (c.kookId || '')) sql.prepare('UPDATE customer_roster SET kook_id = NULL WHERE id = ?').run(c.id)
  }
  const put = sql.prepare(`INSERT INTO customer_roster(id, kook_name, kook_tag, vip_floor, user_id, kook_id, note, source, created_at, updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET kook_name = excluded.kook_name, kook_tag = excluded.kook_tag,
      vip_floor = excluded.vip_floor, user_id = excluded.user_id, kook_id = excluded.kook_id, note = excluded.note,
      source = excluded.source, created_at = excluded.created_at, updated_at = excluded.updated_at`)
  for (const c of list) {
    put.run(c.id, c.kookName, c.kookTag ?? '', c.vipFloor ?? 0, c.userId || null, c.kookId || null, c.note ?? '', c.source ?? '',
      c.createdAt ?? 0, c.updatedAt ?? c.createdAt ?? 0)
  }
}

export function ledgerInitFromRow(r) {
  return {
    staffId: r.staff_id,
    legacyIncome: r.legacy_income,
    legacyWithdrawn: r.legacy_withdrawn,
    importedAt: r.imported_at,
  }
}

export function writeLedgerInit(sql, list) {
  const keep = new Set(list.map(x => x.staffId))
  for (const { staff_id } of sql.prepare('SELECT staff_id FROM staff_ledger_init').all()) {
    if (!keep.has(staff_id)) sql.prepare('DELETE FROM staff_ledger_init WHERE staff_id = ?').run(staff_id)
  }
  const put = sql.prepare(`INSERT INTO staff_ledger_init(staff_id, legacy_income, legacy_withdrawn, imported_at)
    VALUES(?,?,?,?) ON CONFLICT(staff_id) DO UPDATE SET legacy_income = excluded.legacy_income,
      legacy_withdrawn = excluded.legacy_withdrawn, imported_at = excluded.imported_at`)
  for (const x of list) {
    put.run(x.staffId, x.legacyIncome ?? 0, x.legacyWithdrawn ?? 0, x.importedAt ?? 0)
  }
}

export function withdrawalFromRow(r) {
  return {
    id: r.id,
    staffId: r.staff_id,
    amount: r.amount,
    status: r.status,
    source: r.source,
    payeeInfo: r.payee_info,
    createdAt: r.created_at,
    createdBy: r.created_by,
    createdByName: r.created_by_name,
    handledAt: r.handled_at ?? null,
    handledBy: r.handled_by ?? '',
    handledByName: r.handled_by_name,
    handleNote: r.handle_note,
    voidedAt: r.voided_at ?? null,
    voidedBy: r.voided_by ?? '',
    voidedByName: r.voided_by_name,
    voidReason: r.void_reason,
  }
}

export function writeWithdrawals(sql, list) {
  const keep = new Set(list.map(w => w.id))
  for (const { id } of sql.prepare('SELECT id FROM withdrawals').all()) {
    if (!keep.has(id)) sql.prepare('DELETE FROM withdrawals WHERE id = ?').run(id)
  }
  const put = sql.prepare(`INSERT INTO withdrawals(id, staff_id, amount, status, source, payee_info, created_at, created_by,
      created_by_name, handled_at, handled_by, handled_by_name, handle_note, voided_at, voided_by, voided_by_name, void_reason)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
    ON CONFLICT(id) DO UPDATE SET staff_id = excluded.staff_id, amount = excluded.amount, status = excluded.status,
      source = excluded.source, payee_info = excluded.payee_info, created_at = excluded.created_at,
      created_by = excluded.created_by, created_by_name = excluded.created_by_name,
      handled_at = excluded.handled_at, handled_by = excluded.handled_by, handled_by_name = excluded.handled_by_name,
      handle_note = excluded.handle_note, voided_at = excluded.voided_at, voided_by = excluded.voided_by,
      voided_by_name = excluded.voided_by_name, void_reason = excluded.void_reason`)
  for (const w of list) {
    put.run(
      w.id, w.staffId, w.amount, w.status, w.source ?? 'booster', w.payeeInfo ?? '',
      w.createdAt ?? 0, w.createdBy ?? '', w.createdByName ?? '',
      w.handledAt ?? null, w.handledBy || null, w.handledByName ?? '', w.handleNote ?? '',
      w.voidedAt ?? null, w.voidedBy || null, w.voidedByName ?? '', w.voidReason ?? '',
    )
  }
}
