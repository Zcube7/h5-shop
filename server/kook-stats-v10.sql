-- V10：KOOK 服务器看板。只存统计需要的 KOOK 用户 ID 和时间，不存昵称、消息内容。
-- 成员进出与回流事件。source：event = 网关实时事件；list = 从成员名单补记（机器人离线期间、首次启用时）。
-- note：回流的原因，rejoin = 退出后重新加入；idle = 7 天以上没活跃后又活跃。
CREATE TABLE kook_member_events (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('join','exit','return')),
  source TEXT NOT NULL CHECK(source IN ('event','list')),
  note TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL,
  day TEXT NOT NULL
);
CREATE INDEX kook_member_events_day ON kook_member_events(guild_id, day, type);
CREATE INDEX kook_member_events_user ON kook_member_events(guild_id, user_id, type, at);

-- 每位成员最近一次在名单里看到的入服时间和最近活跃时间，用来发现新进、退出和回流。
CREATE TABLE kook_member_activity (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  joined_at INTEGER,
  active_at INTEGER,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) WITHOUT ROWID;

-- 某天有活跃的成员（按北京时间算天），每人每天一行，用来算日活。
CREATE TABLE kook_daily_active (
  guild_id TEXT NOT NULL,
  day TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, day, user_id)
) WITHOUT ROWID;

-- 定时采样的服务器人数和在线人数。online = KOOK 给出的在线人数；online_members = 成员名单里标记在线的人数。
CREATE TABLE kook_guild_samples (
  guild_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  members INTEGER NOT NULL,
  online INTEGER NOT NULL,
  online_members INTEGER NOT NULL,
  PRIMARY KEY (guild_id, at)
) WITHOUT ROWID;
