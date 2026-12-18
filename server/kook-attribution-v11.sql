-- v11：下单时记录名册已经关联的 KOOK ID。未确定的渠道可以补齐，已确定的渠道不随换绑、退服、退款改变。
CREATE TABLE kook_order_sources (
  order_id TEXT PRIMARY KEY REFERENCES orders(id) ON DELETE CASCADE,
  kook_id TEXT,
  guild_id TEXT,
  url_code TEXT REFERENCES kook_invites(url_code),
  joined_at INTEGER,
  CHECK ((url_code IS NULL) = (joined_at IS NULL))
) WITHOUT ROWID;
CREATE INDEX kook_order_sources_pending ON kook_order_sources(kook_id) WHERE url_code IS NULL AND kook_id IS NOT NULL;
CREATE INDEX kook_invite_history ON kook_invite_members(user_id, joined_at) WHERE user_id IS NOT NULL;

-- v10 没有检查候选是否唯一。保留原始 user_id，只有同服、同一秒附近仅有此人进服时才确认。
-- 旧库未留足证据的记录，可以在下次拉到成员及邀请名单时重新核实。
ALTER TABLE kook_invite_members ADD COLUMN verified INTEGER NOT NULL DEFAULT 0;
CREATE TEMP TABLE invite_join_evidence (
  guild_id TEXT, joined_at INTEGER, user_id TEXT,
  PRIMARY KEY (guild_id, joined_at, user_id)
) WITHOUT ROWID;
INSERT OR IGNORE INTO invite_join_evidence
  SELECT guild_id,joined_at,user_id FROM kook_member_activity WHERE joined_at IS NOT NULL;
INSERT OR IGNORE INTO invite_join_evidence
  SELECT guild_id,at,user_id FROM kook_member_events WHERE type='join';
UPDATE kook_invite_members AS m SET verified=1
WHERE m.user_id IS NOT NULL AND m.tag<>'' AND (
  SELECT count(DISTINCT e.user_id)=1 AND min(e.user_id)=m.user_id
  FROM kook_invites i JOIN invite_join_evidence e ON e.guild_id=i.guild_id
  WHERE i.url_code=m.url_code AND e.joined_at BETWEEN m.joined_at-1000 AND m.joined_at+1000
);
DROP TABLE invite_join_evidence;
