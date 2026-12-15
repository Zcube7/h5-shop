-- V1 的审计记录继续保留，旧请求没有记录的原因留空。
ALTER TABLE audit_logs ADD COLUMN username TEXT;
ALTER TABLE audit_logs ADD COLUMN display_name TEXT;
ALTER TABLE audit_logs ADD COLUMN role TEXT;
ALTER TABLE audit_logs ADD COLUMN reason TEXT;
CREATE INDEX audit_by_time ON audit_logs(at DESC, id DESC);

-- 只保存计入限流的验证失败。清除计数不会删除审计记录。
CREATE TABLE auth_failures (
  audit_id INTEGER PRIMARY KEY REFERENCES audit_logs(id),
  realm TEXT NOT NULL CHECK(realm IN ('staff','buyer','recover')),
  subject TEXT NOT NULL,
  at INTEGER NOT NULL,
  cleared INTEGER NOT NULL DEFAULT 0 CHECK(cleared IN (0,1))
);
CREATE INDEX failures_by_time ON auth_failures(at);
CREATE INDEX failures_by_account ON auth_failures(realm,subject,at);
