-- V5：顾客名册。记录 KOOK 等渠道里的顾客昵称、标签和等级；关联买家后，该等级作为商城 VIP 的保底。
-- 增量建表加列，不重建已有表。

-- 生效中的保底等级。由后台关联、解除关联、修改或删除名册时同步，未关联的名册不影响买家。
ALTER TABLE users ADD COLUMN vip_floor INTEGER NOT NULL DEFAULT 0 CHECK(vip_floor BETWEEN 0 AND 6);

CREATE TABLE customer_roster (
  id INTEGER PRIMARY KEY,
  kook_name TEXT NOT NULL UNIQUE CHECK(kook_name <> ''),
  kook_tag TEXT NOT NULL DEFAULT '',
  vip_floor INTEGER NOT NULL DEFAULT 0 CHECK(vip_floor BETWEEN 0 AND 6),
  user_id TEXT UNIQUE REFERENCES users(id),
  note TEXT NOT NULL DEFAULT '',
  source TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX roster_by_floor ON customer_roster(vip_floor);

DROP VIEW v_buyers;
CREATE VIEW v_buyers AS
SELECT u.id, u.username, u.nickname, u.phone, u.email, u.birthday, u.status, u.admin_remark,
  u.joined_at, datetime(u.joined_at / 1000, 'unixepoch', '+8 hours') AS joined_time,
  u.vip_floor, r.kook_name,
  (SELECT count(*) FROM orders o WHERE o.user_id = u.id) AS order_count,
  (SELECT count(*) FROM vip_family f WHERE f.user_id = u.id) AS family_size
FROM users u LEFT JOIN customer_roster r ON r.user_id = u.id;
