-- 微信小程序的身份、绑定和登录令牌，随店铺备份。仅增建独立表，不改变原有业务表及升级顺序。
-- 一个微信最多绑定一个买家和一个打手；一个买家或打手也只能绑定一个微信。
CREATE TABLE IF NOT EXISTS wechat_accounts (
  openid TEXT PRIMARY KEY,
  user_id TEXT UNIQUE REFERENCES users(id) ON DELETE SET NULL,
  staff_id TEXT UNIQUE REFERENCES staff(id) ON DELETE SET NULL,
  user_bound_at INTEGER,
  staff_bound_at INTEGER,
  created_at INTEGER NOT NULL,
  last_seen_at INTEGER NOT NULL
);
-- 只保存令牌的摘要。令牌认的是微信身份，能做什么取决于当时的绑定：解绑、停用或调岗后立即失去对应权限。
CREATE TABLE IF NOT EXISTS wechat_sessions (
  digest TEXT PRIMARY KEY,
  openid TEXT NOT NULL REFERENCES wechat_accounts(openid) ON DELETE CASCADE,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS wechat_session_owner ON wechat_sessions(openid);
