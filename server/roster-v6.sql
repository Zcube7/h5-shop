-- V6：顾客名册记录 KOOK 用户 ID。按 ID 识别顾客，改了昵称也能对上；同一 KOOK 账号只对应一条名册。
ALTER TABLE customer_roster ADD COLUMN kook_id TEXT CHECK(kook_id IS NULL OR kook_id <> '');
CREATE UNIQUE INDEX roster_kook_id ON customer_roster(kook_id) WHERE kook_id IS NOT NULL;
