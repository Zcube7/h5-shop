-- V10：KOOK 服务器看板和推广渠道。只存统计需要的 KOOK 用户 ID 和时间，不存昵称、消息内容。
-- 成员进出与回流事件。source：event = 网关实时事件；list = 从成员名单补记（机器人离线期间、首次启用时）。
-- note：回流的原因，rejoin = 退出后重新加入；idle = 7 天以上没活跃后又活跃。
CREATE TABLE IF NOT EXISTS kook_member_events (
  id INTEGER PRIMARY KEY,
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('join','exit','return')),
  source TEXT NOT NULL CHECK(source IN ('event','list')),
  note TEXT NOT NULL DEFAULT '',
  at INTEGER NOT NULL,
  day TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS kook_member_events_day ON kook_member_events(guild_id, day, type);
CREATE INDEX IF NOT EXISTS kook_member_events_user ON kook_member_events(guild_id, user_id, type, at);

-- 每位成员最近一次在名单里看到的入服时间和最近活跃时间，用来发现新进、退出和回流。
CREATE TABLE IF NOT EXISTS kook_member_activity (
  guild_id TEXT NOT NULL,
  user_id TEXT NOT NULL,
  joined_at INTEGER,
  active_at INTEGER,
  seen_at INTEGER NOT NULL,
  PRIMARY KEY (guild_id, user_id)
) WITHOUT ROWID;

-- 某天有活跃的成员（按北京时间算天），每人每天一行，用来算日活。
CREATE TABLE IF NOT EXISTS kook_daily_active (
  guild_id TEXT NOT NULL,
  day TEXT NOT NULL,
  user_id TEXT NOT NULL,
  PRIMARY KEY (guild_id, day, user_id)
) WITHOUT ROWID;

-- 定时采样的服务器人数和在线人数。online = KOOK 给出的在线人数；online_members = 成员名单里标记在线的人数。
CREATE TABLE IF NOT EXISTS kook_guild_samples (
  guild_id TEXT NOT NULL,
  at INTEGER NOT NULL,
  members INTEGER NOT NULL,
  online INTEGER NOT NULL,
  online_members INTEGER NOT NULL,
  PRIMARY KEY (guild_id, at)
) WITHOUT ROWID;

-- 推广渠道：给每个来源一条专属邀请链接（后台新建的，或从服务器已有链接导入的）。
-- total / kept / lost 是 KOOK 给的进服、仍在服务器、已离开人数；joined7 / joined30 近 7、30 天进服；active7 留下的人里 7 天内活跃的。
CREATE TABLE IF NOT EXISTS kook_invites (
  url_code TEXT PRIMARY KEY,
  guild_id TEXT NOT NULL,
  channel_id TEXT NOT NULL DEFAULT '',
  channel_name TEXT NOT NULL DEFAULT '',
  url TEXT NOT NULL,
  label TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  origin TEXT NOT NULL CHECK(origin IN ('created','imported')),
  creator TEXT NOT NULL DEFAULT '',
  expire_at INTEGER,
  max_uses INTEGER,
  created_at INTEGER NOT NULL,
  added_by TEXT,
  added_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK(status IN ('active','stopped')),
  stopped_at INTEGER,
  synced_at INTEGER,
  sync_error TEXT,
  total INTEGER NOT NULL DEFAULT 0,
  kept INTEGER NOT NULL DEFAULT 0,
  lost INTEGER NOT NULL DEFAULT 0,
  joined7 INTEGER NOT NULL DEFAULT 0,
  joined30 INTEGER NOT NULL DEFAULT 0,
  active7 INTEGER NOT NULL DEFAULT 0
);

-- 每条链接每天的进服、留存、离开（取当天最后一次统计），看趋势用。
CREATE TABLE IF NOT EXISTS kook_invite_daily (
  url_code TEXT NOT NULL,
  day TEXT NOT NULL,
  total INTEGER NOT NULL,
  kept INTEGER NOT NULL,
  lost INTEGER NOT NULL,
  PRIMARY KEY (url_code, day)
) WITHOUT ROWID;

-- 通过链接进服的人。KOOK 只给打码昵称，这里只存进服时间和 # 后的编号；
-- 按「进服时间（秒）+ 编号」对上服务器成员后才记 user_id，用来关联 KOOK 顾客名册和订单。
CREATE TABLE IF NOT EXISTS kook_invite_members (
  url_code TEXT NOT NULL,
  joined_at INTEGER NOT NULL,
  tag TEXT NOT NULL,
  user_id TEXT,
  left_guild INTEGER NOT NULL DEFAULT 0,
  active_at INTEGER,
  PRIMARY KEY (url_code, joined_at, tag)
) WITHOUT ROWID;
