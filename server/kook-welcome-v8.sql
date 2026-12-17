-- V8：KOOK 新人进服欢迎私信去重记录。同一服务器同一用户只发送一次（含退服重进与重启后去重）。
CREATE TABLE kook_welcomes (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  event_id TEXT NOT NULL,
  status TEXT NOT NULL CHECK(status IN ('pending','sent','blocked','skipped','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL,
  sent_at INTEGER,
  last_error TEXT,
  PRIMARY KEY (guild_id, user_id)
);
CREATE INDEX kook_welcomes_status ON kook_welcomes(status, created_at);
