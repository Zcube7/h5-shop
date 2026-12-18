-- 机器人自己的发送记录，随店铺备份。仅增建独立表，不改变原有业务表及升级顺序。
CREATE TABLE IF NOT EXISTS kook_report_runs (
  kind TEXT NOT NULL CHECK(kind IN ('daily','weekly','adminDaily','adminWeekly')),
  period_end INTEGER NOT NULL,
  PRIMARY KEY (kind, period_end)
);
CREATE TABLE IF NOT EXISTS kook_report_jobs (
  kind TEXT NOT NULL,
  period_end INTEGER NOT NULL,
  staff_id TEXT NOT NULL,
  kook_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sending','sent','failed','skipped')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  PRIMARY KEY (kind, period_end, staff_id),
  FOREIGN KEY (kind, period_end) REFERENCES kook_report_runs(kind, period_end) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS kook_report_due ON kook_report_jobs(next_at) WHERE status='queued';
