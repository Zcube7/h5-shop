-- 一个 KOOK 账号可以同时是顾客、打手或员工，只保存一份可展示资料。
-- 不写入 users.avatar、booster_profiles.avatar、岗位或 VIP 保底。
CREATE VIEW kook_profile_targets AS
  SELECT kook_id FROM customer_roster WHERE kook_id IS NOT NULL
  UNION SELECT kook_id FROM staff WHERE kook_id IS NOT NULL;

CREATE TABLE kook_profiles (
  guild_id TEXT NOT NULL,
  kook_id TEXT NOT NULL,
  source TEXT NOT NULL,
  nickname TEXT NOT NULL DEFAULT '',
  username TEXT NOT NULL DEFAULT '',
  identify_num TEXT NOT NULL DEFAULT '',
  avatar TEXT NOT NULL DEFAULT '',
  roles TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(roles)),
  aliases TEXT NOT NULL DEFAULT '[]' CHECK(json_valid(aliases)),
  online INTEGER CHECK(online IN (0,1)),
  active_at INTEGER,
  in_guild INTEGER NOT NULL CHECK(in_guild IN (0,1)),
  synced_at INTEGER NOT NULL,
  retry_at INTEGER,
  PRIMARY KEY (guild_id,kook_id)
) WITHOUT ROWID;
