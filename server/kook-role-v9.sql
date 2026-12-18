-- V9：KOOK 身份组与频道权限自动同步队列及执行记录（顾客升 VIP、打手等级调整与晋升贺卡、员工停用撤权）。
CREATE TABLE IF NOT EXISTS kook_role_tasks (
  id INTEGER PRIMARY KEY,
  kind TEXT NOT NULL CHECK(kind IN ('vip_upgrade','booster_rank','staff_disable','staff_role')),
  dedupe_key TEXT UNIQUE,
  subject_id TEXT NOT NULL,
  subject_name TEXT NOT NULL DEFAULT '',
  kook_user_id TEXT NOT NULL DEFAULT '',
  guild_id TEXT NOT NULL DEFAULT '',
  summary TEXT NOT NULL DEFAULT '',
  payload TEXT NOT NULL,
  progress TEXT NOT NULL DEFAULT '{}',
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sent','blocked','skipped','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  next_at INTEGER NOT NULL,
  sent_at INTEGER,
  last_error TEXT
);
CREATE INDEX IF NOT EXISTS kook_role_tasks_due ON kook_role_tasks(status, next_at);
CREATE INDEX IF NOT EXISTS kook_role_tasks_created ON kook_role_tasks(created_at DESC);
