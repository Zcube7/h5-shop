// V4：人员分层。员工账号（管理员 / 客服 / 打手）+ 打手档案与专区，买家单独一层。
// 字段从 JSON 拆成真正的列，加约束、索引、触发器和只读查询视图。
// 调用方在事务外关闭外键检查，并在同一个事务里调用 migratePeople；任何一步失败都整体回滚。
import { BOOSTER_ACTIVE_STATUSES } from '../src/constants/order.js'

const ids = rows => rows.map(r => r.id).join('、')

// 已拆成列的字段，从旧 doc 里去掉后剩下的放进 extra。salt 和密码哈希永不进入 extra。
const STAFF_KEYS = ['id', 'username', 'name', 'role', 'status', 'employeeNo', 'contact', 'kookId', 'internalNote',
  'mustChangePassword', 'createdAt', 'lastLoginAt', 'salt', 'passwordHash', 'games', 'online', 'maxActive', 'profile']
const USER_KEYS = ['id', 'username', 'nickname', 'avatarColor', 'avatar', 'phone', 'email', 'bio', 'birthday', 'status',
  'adminRemark', 'joinedAt', 'familyLockedAt', 'familyLockedCount', 'familyIds']
const removeKeys = keys => keys.map(k => `'$.${k}'`).join(',')

// 新表先用 _v4 后缀建好，拷贝并对账后再删旧表、改名。外键按表名引用，改名后自然指向新表。
export const PEOPLE_TABLES = `
CREATE TABLE staff_v4 (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('admin','cs','booster')),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')),
  employee_no TEXT COLLATE NOCASE CHECK(employee_no IS NULL OR (length(employee_no) BETWEEN 1 AND 16 AND employee_no NOT GLOB '*[^A-Z0-9-]*')),
  contact TEXT NOT NULL DEFAULT '',
  kook_id TEXT CHECK(kook_id IS NULL OR kook_id <> ''),
  internal_note TEXT NOT NULL DEFAULT '',
  password_hash TEXT,
  must_change_password INTEGER NOT NULL DEFAULT 0 CHECK(must_change_password IN (0,1)),
  created_at INTEGER NOT NULL,
  last_login_at INTEGER,
  booster_archive TEXT CHECK(booster_archive IS NULL OR json_valid(booster_archive)),
  extra TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(extra))
);
CREATE TABLE booster_profiles_v4 (
  staff_id TEXT PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
  online INTEGER NOT NULL DEFAULT 0 CHECK(online IN (0,1)),
  max_active INTEGER NOT NULL DEFAULT 3 CHECK(max_active BETWEEN 1 AND 20),
  rank TEXT NOT NULL DEFAULT '',
  gender TEXT NOT NULL DEFAULT '' CHECK(gender IN ('','male','female')),
  bio TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT ''
);
CREATE TABLE booster_games_v4 (
  staff_id TEXT NOT NULL REFERENCES booster_profiles(staff_id) ON DELETE CASCADE,
  category_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  PRIMARY KEY(staff_id, category_id)
);
CREATE TABLE users_v4 (
  id TEXT PRIMARY KEY,
  username TEXT NOT NULL COLLATE NOCASE UNIQUE,
  nickname TEXT NOT NULL,
  avatar_color TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  phone TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  bio TEXT NOT NULL DEFAULT '',
  birthday TEXT CHECK(birthday IS NULL OR birthday GLOB '[0-1][0-9]-[0-3][0-9]'),
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','disabled')),
  admin_remark TEXT NOT NULL DEFAULT '',
  joined_at INTEGER NOT NULL,
  family_locked_at INTEGER,
  family_locked_count INTEGER,
  password_hash TEXT NOT NULL,
  recovery_hash TEXT NOT NULL,
  extra TEXT NOT NULL DEFAULT '{}' CHECK(json_valid(extra))
);`

const active = BOOSTER_ACTIVE_STATUSES.map(s => `'${s}'`).join(',')
const beijing = col => `datetime(${col} / 1000, 'unixepoch', '+8 hours')`

// 改名完成后建立。视图只读，不含内部备注、归档资料、密码和恢复码。
export const PEOPLE_OBJECTS = `
CREATE INDEX staff_by_role ON staff(role, status);
CREATE UNIQUE INDEX staff_employee_no ON staff(employee_no) WHERE employee_no IS NOT NULL;
CREATE UNIQUE INDEX staff_kook ON staff(kook_id) WHERE kook_id IS NOT NULL;
CREATE INDEX booster_games_by_category ON booster_games(category_id);
CREATE INDEX users_joined ON users(joined_at);
CREATE INDEX users_phone ON users(phone) WHERE phone <> '';
CREATE INDEX users_birthday ON users(birthday) WHERE birthday IS NOT NULL;
ALTER TABLE orders ADD COLUMN cs_id TEXT GENERATED ALWAYS AS (NULLIF(doc->>'csId', '')) VIRTUAL;
CREATE INDEX order_by_cs ON orders(cs_id, created_at) WHERE cs_id IS NOT NULL;

CREATE TRIGGER booster_profile_owner BEFORE INSERT ON booster_profiles
WHEN (SELECT role FROM staff WHERE id = NEW.staff_id) IS NOT 'booster'
BEGIN SELECT RAISE(ABORT, '只有打手可以有打手档案'); END;
CREATE TRIGGER booster_profile_move BEFORE UPDATE OF staff_id ON booster_profiles
WHEN (SELECT role FROM staff WHERE id = NEW.staff_id) IS NOT 'booster'
BEGIN SELECT RAISE(ABORT, '只有打手可以有打手档案'); END;
CREATE TRIGGER staff_leave_booster BEFORE UPDATE OF role ON staff
WHEN OLD.role = 'booster' AND NEW.role <> 'booster' AND EXISTS (SELECT 1 FROM booster_profiles WHERE staff_id = OLD.id)
BEGIN SELECT RAISE(ABORT, '打手改为其他角色前需先归档打手档案'); END;

CREATE VIEW v_staff AS
SELECT s.id, s.employee_no, s.username, s.name, s.role,
  CASE s.role WHEN 'admin' THEN '管理员' WHEN 'cs' THEN '客服' ELSE '打手' END AS role_text,
  s.status, s.contact, s.kook_id, s.password_hash IS NOT NULL AS has_login, s.must_change_password,
  s.created_at, ${beijing('s.created_at')} AS created_time,
  s.last_login_at, ${beijing('s.last_login_at')} AS last_login_time,
  p.online, p.max_active, p.rank, p.gender
FROM staff s LEFT JOIN booster_profiles p ON p.staff_id = s.id;

CREATE VIEW v_boosters AS
SELECT s.id, s.employee_no, s.name, s.status, s.password_hash IS NOT NULL AS has_login,
  p.online, p.max_active, p.rank, p.gender,
  (SELECT group_concat(coalesce(c.doc->>'label', c.doc->>'name', g.category_id), '、' ORDER BY g.position)
     FROM booster_games g LEFT JOIN categories c ON c.id = g.category_id WHERE g.staff_id = s.id) AS games,
  (SELECT count(DISTINCT a.order_id) FROM order_assignments a JOIN orders o ON o.id = a.order_id
     WHERE a.staff_id = s.id AND a.ended_at IS NULL
       AND (o.status IN (${active}) OR (o.status = 'refunding' AND o.doc->>'refundFrom' IN (${active})))) AS active_orders
FROM staff s JOIN booster_profiles p ON p.staff_id = s.id
WHERE s.role = 'booster';

CREATE VIEW v_buyers AS
SELECT u.id, u.username, u.nickname, u.phone, u.email, u.birthday, u.status, u.admin_remark,
  u.joined_at, ${beijing('u.joined_at')} AS joined_time,
  (SELECT count(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
  (SELECT count(*) FROM vip_family f WHERE f.user_id = u.id) AS family_size
FROM users u;`

// 迁移前检查：结构性错误直接中止，并列出出问题的记录编号，方便定位。
function precheck(sql) {
  const problems = []
  const add = (what, rows) => rows.length && problems.push(what + '：' + ids(rows))
  add('员工数据不是有效 JSON', sql.prepare('SELECT id FROM staff WHERE NOT json_valid(doc)').all())
  add('打手档案不是有效 JSON', sql.prepare('SELECT staff_id AS id FROM booster_profiles WHERE NOT json_valid(doc)').all())
  add('买家数据不是有效 JSON', sql.prepare('SELECT id FROM users WHERE NOT json_valid(doc)').all())
  if (problems.length) throw new Error('人员数据升级前检查未通过。' + problems.join('；'))
  add('员工状态无效', sql.prepare("SELECT id FROM staff WHERE coalesce(doc->>'status','active') NOT IN ('active','disabled')").all())
  add('员工缺少账号或创建时间', sql.prepare("SELECT id FROM staff WHERE coalesce(doc->>'username','') = '' OR typeof(doc->>'createdAt') NOT IN ('integer','null')").all())
  add('打手缺少档案', sql.prepare("SELECT s.id FROM staff s LEFT JOIN booster_profiles p ON p.staff_id = s.id WHERE s.role = 'booster' AND p.staff_id IS NULL").all())
  add('打手专区不是数组', sql.prepare("SELECT s.id FROM staff s JOIN booster_profiles p ON p.staff_id = s.id WHERE s.role = 'booster' AND coalesce(json_type(p.doc, '$.games'), 'array') <> 'array'").all())
  add('打手专区编号无效', sql.prepare("SELECT DISTINCT s.id FROM staff s JOIN booster_profiles p ON p.staff_id = s.id, json_each(p.doc, '$.games') g WHERE s.role = 'booster' AND (g.type <> 'text' OR g.value = '')").all())
  add('工号格式无效', sql.prepare("SELECT id FROM staff WHERE coalesce(trim(doc->>'employeeNo'), '') <> '' AND (length(trim(doc->>'employeeNo')) > 16 OR upper(trim(doc->>'employeeNo')) GLOB '*[^A-Z0-9-]*')").all())
  add('工号重复', sql.prepare("SELECT id FROM staff WHERE upper(trim(doc->>'employeeNo')) IN (SELECT upper(trim(doc->>'employeeNo')) AS no FROM staff WHERE coalesce(trim(doc->>'employeeNo'), '') <> '' GROUP BY no HAVING count(*) > 1)").all())
  add('买家状态无效', sql.prepare("SELECT id FROM users WHERE coalesce(doc->>'status','active') NOT IN ('active','disabled')").all())
  add('买家生日格式无效', sql.prepare("SELECT id FROM users WHERE coalesce(doc->>'birthday', '') <> '' AND NOT (doc->>'birthday' GLOB '[0-1][0-9]-[0-3][0-9]')").all())
  add('买家缺少注册时间', sql.prepare("SELECT id FROM users WHERE typeof(doc->>'joinedAt') NOT IN ('integer','null')").all())
  if (problems.length) throw new Error('人员数据升级前检查未通过。' + problems.join('；'))
}

function copy(sql) {
  sql.exec(`
INSERT INTO staff_v4(id, username, name, role, status, employee_no, contact, kook_id, internal_note, password_hash,
  must_change_password, created_at, last_login_at, booster_archive, extra)
SELECT s.id, s.doc->>'username', coalesce(s.doc->>'name', ''), s.role, coalesce(s.doc->>'status', 'active'),
  NULLIF(upper(trim(coalesce(s.doc->>'employeeNo', ''))), ''),
  coalesce(s.doc->>'contact', ''), NULLIF(trim(coalesce(s.doc->>'kookId', '')), ''), coalesce(s.doc->>'internalNote', ''),
  s.password_hash, CASE WHEN s.doc->>'mustChangePassword' THEN 1 ELSE 0 END,
  coalesce(s.doc->>'createdAt', 0), s.doc->>'lastLoginAt',
  CASE WHEN s.role <> 'booster' AND json_type(p.doc, '$.profile') = 'object' THEN p.doc->'$.profile' END,
  json_remove(s.doc, ${removeKeys(STAFF_KEYS)})
FROM staff s LEFT JOIN booster_profiles p ON p.staff_id = s.id ORDER BY s.rowid;

INSERT INTO booster_profiles_v4(staff_id, online, max_active, rank, gender, bio, avatar)
SELECT s.id, CASE WHEN p.doc->>'online' THEN 1 ELSE 0 END,
  CASE WHEN typeof(p.doc->>'maxActive') = 'integer' AND p.doc->>'maxActive' BETWEEN 1 AND 20 THEN p.doc->>'maxActive' ELSE 3 END,
  coalesce(p.doc->>'$.profile.rank', ''),
  CASE WHEN p.doc->>'$.profile.gender' IN ('male', 'female') THEN p.doc->>'$.profile.gender' ELSE '' END,
  coalesce(p.doc->>'$.profile.bio', ''), coalesce(p.doc->>'$.profile.avatar', '')
FROM staff s JOIN booster_profiles p ON p.staff_id = s.id WHERE s.role = 'booster' ORDER BY s.rowid;

INSERT OR IGNORE INTO booster_games_v4(staff_id, category_id, position)
SELECT s.id, g.value, g.key FROM staff s JOIN booster_profiles p ON p.staff_id = s.id, json_each(p.doc, '$.games') g
WHERE s.role = 'booster' ORDER BY s.rowid, g.key;

INSERT INTO users_v4(id, username, nickname, avatar_color, avatar, phone, email, bio, birthday, status, admin_remark,
  joined_at, family_locked_at, family_locked_count, password_hash, recovery_hash, extra)
SELECT id, doc->>'username', coalesce(doc->>'nickname', ''), coalesce(doc->>'avatarColor', ''), coalesce(doc->>'avatar', ''),
  coalesce(doc->>'phone', ''), coalesce(doc->>'email', ''), coalesce(doc->>'bio', ''), NULLIF(coalesce(doc->>'birthday', ''), ''),
  coalesce(doc->>'status', 'active'), coalesce(doc->>'adminRemark', ''), coalesce(doc->>'joinedAt', 0),
  doc->>'familyLockedAt', doc->>'familyLockedCount', password_hash, recovery_hash,
  json_remove(doc, ${removeKeys(USER_KEYS)})
FROM users ORDER BY rowid;`)
}

// 对账：拷贝结果与旧表逐条核对。哈希只做比较，不输出。
function reconcile(sql) {
  const fail = (what, rows) => {
    if (rows.length) throw new Error('人员数据升级对账失败：' + what + '：' + ids(rows))
  }
  const count = table => sql.prepare('SELECT count(*) AS n FROM ' + table).get().n
  if (count('staff') !== count('staff_v4')) throw new Error('人员数据升级对账失败：员工数量不一致')
  if (count('users') !== count('users_v4')) throw new Error('人员数据升级对账失败：买家数量不一致')
  fail('员工账号、角色、密码或 KOOK 绑定不一致', sql.prepare(`
    SELECT o.id FROM staff o LEFT JOIN staff_v4 n ON n.id = o.id
    WHERE n.id IS NULL OR n.username IS NOT o.username OR n.role IS NOT o.role OR n.password_hash IS NOT o.password_hash
      OR n.kook_id IS NOT NULLIF(trim(coalesce(o.doc->>'kookId', '')), '')`).all())
  fail('买家账号、密码或恢复码不一致', sql.prepare(`
    SELECT o.id FROM users o LEFT JOIN users_v4 n ON n.id = o.id
    WHERE n.id IS NULL OR n.username IS NOT o.username OR n.password_hash IS NOT o.password_hash OR n.recovery_hash IS NOT o.recovery_hash`).all())
  fail('打手档案缺失', sql.prepare(`
    SELECT s.id FROM staff_v4 s LEFT JOIN booster_profiles_v4 p ON p.staff_id = s.id WHERE s.role = 'booster' AND p.staff_id IS NULL`).all())
  fail('非打手出现了现役档案', sql.prepare(`
    SELECT s.id FROM staff_v4 s JOIN booster_profiles_v4 p ON p.staff_id = s.id WHERE s.role <> 'booster'`).all())
  // 专区：旧数组去重后保持原顺序，与新表按位置读出的结果一致。
  const games = sql.prepare("SELECT s.id, p.doc->'$.games' AS games FROM staff s JOIN booster_profiles p ON p.staff_id = s.id WHERE s.role = 'booster'").all()
  const now = sql.prepare('SELECT category_id FROM booster_games_v4 WHERE staff_id = ? ORDER BY position')
  fail('打手专区或顺序不一致', games.filter(r => {
    const old = [...new Set(JSON.parse(r.games || '[]'))]
    const next = now.all(r.id).map(g => g.category_id)
    return JSON.stringify(old) !== JSON.stringify(next)
  }))
  const archived = sql.prepare(`SELECT count(*) AS n FROM staff s JOIN booster_profiles p ON p.staff_id = s.id
    WHERE s.role <> 'booster' AND json_type(p.doc, '$.profile') = 'object'`).get().n
  if (archived !== sql.prepare('SELECT count(*) AS n FROM staff_v4 WHERE booster_archive IS NOT NULL').get().n) {
    throw new Error('人员数据升级对账失败：转岗员工的打手资料归档数量不一致')
  }
}

/** 在调用方已开启的写事务里执行。hooks.afterSwap 仅供测试模拟换表后失败。 */
export function migratePeople(sql, hooks = {}) {
  sql.exec('PRAGMA legacy_alter_table=OFF')
  precheck(sql)
  sql.exec(PEOPLE_TABLES)
  copy(sql)
  reconcile(sql)
  const family = sql.prepare('SELECT user_id, staff_id, position FROM vip_family ORDER BY user_id, position').all()
  sql.exec(`
DROP TABLE booster_profiles;
DROP TABLE staff;
DROP TABLE users;
ALTER TABLE staff_v4 RENAME TO staff;
ALTER TABLE booster_profiles_v4 RENAME TO booster_profiles;
ALTER TABLE booster_games_v4 RENAME TO booster_games;
ALTER TABLE users_v4 RENAME TO users;`)
  hooks.afterSwap?.(sql)
  sql.exec(PEOPLE_OBJECTS)
  const broken = sql.prepare('PRAGMA foreign_key_check').all()
  if (broken.length) throw new Error('人员数据升级后外键校验失败：' + broken.map(r => r.table + '#' + r.rowid).join('、'))
  const after = sql.prepare('SELECT user_id, staff_id, position FROM vip_family ORDER BY user_id, position').all()
  if (JSON.stringify(family) !== JSON.stringify(after)) throw new Error('人员数据升级对账失败：VIP 小家庭名单发生变化')
}
