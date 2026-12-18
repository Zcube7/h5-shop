-- KOOK 昵称是显示信息，允许同名。原名册行号、买家、KOOK ID 和来源均原样保留。
DROP VIEW v_buyers;
CREATE TABLE customer_roster_v11 (
  id INTEGER PRIMARY KEY,
  kook_name TEXT NOT NULL CHECK(kook_name <> ''),
  kook_tag TEXT NOT NULL DEFAULT '',
  vip_floor INTEGER NOT NULL DEFAULT 0 CHECK(vip_floor BETWEEN 0 AND 6),
  user_id TEXT UNIQUE REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  kook_id TEXT CHECK(kook_id IS NULL OR kook_id <> '')
);
INSERT INTO customer_roster_v11
SELECT id,kook_name,kook_tag,vip_floor,user_id,note,source,created_at,updated_at,kook_id FROM customer_roster;
DROP TABLE customer_roster;
ALTER TABLE customer_roster_v11 RENAME TO customer_roster;
CREATE INDEX roster_by_floor ON customer_roster(vip_floor);
CREATE UNIQUE INDEX roster_kook_id ON customer_roster(kook_id) WHERE kook_id IS NOT NULL;
CREATE VIEW v_buyers AS
SELECT u.id, u.username, u.nickname, u.phone, u.email, u.birthday, u.status, u.admin_remark,
  u.joined_at, datetime(u.joined_at / 1000, 'unixepoch', '+8 hours') AS joined_time,
  u.vip_floor, r.kook_name, r.kook_id, coalesce(json_extract(u.extra, '$.managed'),0) AS managed,
  (SELECT count(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
  (SELECT count(*) FROM vip_family f WHERE f.user_id = u.id) AS family_size
FROM users u LEFT JOIN customer_roster r ON r.user_id = u.id;

-- 合并空档案或删除误建的空档案后也不复用编号，避免旧页面的选人结果指向新人。
CREATE TABLE customer_counters (id INTEGER PRIMARY KEY CHECK(id=1), buyer INTEGER NOT NULL, roster INTEGER NOT NULL);
INSERT INTO customer_counters VALUES(1, (SELECT max(20000,coalesce(max(CAST(id AS INTEGER)),0)) FROM users),
  (SELECT coalesce(max(id),0) FROM customer_roster));
CREATE TRIGGER customer_buyer_number AFTER INSERT ON users BEGIN
  UPDATE customer_counters SET buyer=max(buyer, CAST(new.id AS INTEGER));
END;
CREATE TRIGGER customer_roster_number AFTER INSERT ON customer_roster BEGIN
  UPDATE customer_counters SET roster=max(roster, new.id);
END;

-- 仅保存开通码的摘要。改绑、解绑或删除后立即作废，即使之后又绑回原 ID。
CREATE TABLE customer_activations (
  user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  kook_id TEXT NOT NULL,
  digest TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL
);
CREATE TRIGGER customer_activation_changed AFTER UPDATE ON customer_roster
WHEN old.user_id IS NOT new.user_id OR old.kook_id IS NOT new.kook_id BEGIN
  DELETE FROM customer_activations WHERE user_id = old.user_id;
END;
CREATE TRIGGER customer_activation_removed AFTER DELETE ON customer_roster BEGIN
  DELETE FROM customer_activations WHERE user_id = old.user_id;
END;
