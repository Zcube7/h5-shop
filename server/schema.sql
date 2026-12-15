-- Stable identities are separate from the flexible fields used by each product.
CREATE TABLE settings (id INTEGER PRIMARY KEY CHECK(id=1), doc TEXT NOT NULL CHECK(json_valid(doc)));
CREATE TABLE users (
  id TEXT PRIMARY KEY, doc TEXT NOT NULL, username TEXT GENERATED ALWAYS AS (doc->>'username') COLLATE NOCASE UNIQUE NOT NULL,
  password_hash TEXT NOT NULL, recovery_hash TEXT NOT NULL
);
CREATE TABLE staff (
  id TEXT PRIMARY KEY, doc TEXT NOT NULL, username TEXT GENERATED ALWAYS AS (doc->>'username') COLLATE NOCASE UNIQUE NOT NULL,
  role TEXT GENERATED ALWAYS AS (doc->>'role') NOT NULL CHECK(role IN ('admin','cs','booster')),
  password_hash TEXT
);
CREATE TABLE sessions (
  digest TEXT PRIMARY KEY, realm TEXT NOT NULL CHECK(realm IN ('buyer','staff')), subject TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX session_owner ON sessions(realm,subject);
CREATE TABLE booster_profiles (staff_id TEXT PRIMARY KEY REFERENCES staff, doc TEXT NOT NULL);
CREATE TABLE partners (
  sender TEXT NOT NULL REFERENCES staff, recipient TEXT NOT NULL REFERENCES staff, accepted INTEGER NOT NULL,
  PRIMARY KEY(sender,recipient), CHECK(sender<>recipient)
);
CREATE TABLE categories (id TEXT PRIMARY KEY, position INTEGER NOT NULL, doc TEXT NOT NULL);
CREATE TABLE banners (id TEXT PRIMARY KEY, position INTEGER NOT NULL, doc TEXT NOT NULL);
CREATE TABLE goods (id TEXT PRIMARY KEY, doc TEXT NOT NULL, category TEXT GENERATED ALWAYS AS (doc->>'categoryId'));
CREATE TABLE goods_options (
  goods_id TEXT NOT NULL REFERENCES goods, position INTEGER NOT NULL, doc TEXT NOT NULL,
  option_id TEXT GENERATED ALWAYS AS (doc->>'id') NOT NULL, PRIMARY KEY(goods_id,position), UNIQUE(goods_id,option_id)
);
CREATE TABLE orders (
  id TEXT PRIMARY KEY, doc TEXT NOT NULL, version INTEGER NOT NULL CHECK(version>=1),
  user_id TEXT GENERATED ALWAYS AS (doc->>'userId') NOT NULL REFERENCES users,
  status TEXT GENERATED ALWAYS AS (doc->>'status') NOT NULL,
  created_at INTEGER GENERATED ALWAYS AS (doc->>'createdAt') NOT NULL,
  amount INTEGER GENERATED ALWAYS AS (doc->>'amount') NOT NULL CHECK(amount>=0)
);
CREATE INDEX order_owner ON orders(user_id,created_at);
CREATE INDEX order_board ON orders(status,created_at);
CREATE TABLE order_details (
  order_id TEXT PRIMARY KEY REFERENCES orders, contact_type TEXT NOT NULL CHECK(contact_type IN ('qq','wechat')),
  contact TEXT NOT NULL, game_id TEXT NOT NULL, team_code TEXT, form TEXT NOT NULL, remark TEXT NOT NULL
);
CREATE TABLE order_events (
  order_id TEXT NOT NULL REFERENCES orders, position INTEGER NOT NULL, doc TEXT NOT NULL, PRIMARY KEY(order_id,position)
);
CREATE TABLE order_reports (
  order_id TEXT NOT NULL REFERENCES orders, position INTEGER NOT NULL, doc TEXT NOT NULL, PRIMARY KEY(order_id,position)
);
CREATE TABLE order_assignments (
  id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders, staff_id TEXT NOT NULL REFERENCES staff,
  round INTEGER NOT NULL, dispatched_at INTEGER NOT NULL, accepted INTEGER NOT NULL, share INTEGER NOT NULL,
  ended_at INTEGER, UNIQUE(order_id,round,staff_id)
);
CREATE UNIQUE INDEX assignment_member ON order_assignments(order_id,staff_id) WHERE ended_at IS NULL;
CREATE TABLE hall_applications (
  id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders, staff_id TEXT NOT NULL REFERENCES staff,
  group_id TEXT NOT NULL, applied_at INTEGER NOT NULL, withdrawn_at INTEGER
);
CREATE UNIQUE INDEX hall_member ON hall_applications(order_id,staff_id) WHERE withdrawn_at IS NULL;
CREATE TABLE vip_family (
  user_id TEXT NOT NULL REFERENCES users, staff_id TEXT NOT NULL REFERENCES staff, position INTEGER NOT NULL,
  PRIMARY KEY(user_id,staff_id), UNIQUE(user_id,position)
);
CREATE TABLE vip_benefits (
  order_id TEXT PRIMARY KEY REFERENCES orders, user_id TEXT NOT NULL REFERENCES users, doc TEXT NOT NULL
);
CREATE TABLE aftersales (
  id INTEGER PRIMARY KEY, order_id TEXT NOT NULL REFERENCES orders, requested_at INTEGER NOT NULL,
  reason TEXT NOT NULL, result TEXT, reviewed_at INTEGER, reviewed_by TEXT, response TEXT
);
CREATE UNIQUE INDEX one_open_claim ON aftersales(order_id) WHERE result IS NULL;
CREATE TABLE files (
  id TEXT PRIMARY KEY, purpose TEXT NOT NULL, owner TEXT NOT NULL, mime TEXT NOT NULL,
  sha256 TEXT NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL, image_id TEXT UNIQUE, ref TEXT
);
CREATE TABLE audit_logs (
  id INTEGER PRIMARY KEY, at INTEGER NOT NULL, actor TEXT NOT NULL, action TEXT NOT NULL, target TEXT, outcome INTEGER NOT NULL
);
CREATE TABLE request_keys (
  actor TEXT NOT NULL, action TEXT NOT NULL, key TEXT NOT NULL, fingerprint TEXT NOT NULL,
  order_id TEXT NOT NULL REFERENCES orders, PRIMARY KEY(actor,action,key)
);
