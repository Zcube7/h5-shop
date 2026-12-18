-- v13：员工内部手机号与旧系统唯一编号、期初账本（旧系统累计收入/已提现）和线下提现打款流水。
CREATE UNIQUE INDEX IF NOT EXISTS staff_phone ON staff(phone) WHERE phone <> '';
CREATE UNIQUE INDEX IF NOT EXISTS staff_legacy_id ON staff(legacy_id) WHERE legacy_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS staff_ledger_init (
  staff_id TEXT PRIMARY KEY REFERENCES staff(id) ON DELETE CASCADE,
  legacy_income INTEGER NOT NULL DEFAULT 0 CHECK(legacy_income >= 0),
  legacy_withdrawn INTEGER NOT NULL DEFAULT 0 CHECK(legacy_withdrawn >= 0),
  imported_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS withdrawals (
  id TEXT PRIMARY KEY,
  staff_id TEXT NOT NULL REFERENCES staff(id) ON DELETE CASCADE,
  amount INTEGER NOT NULL CHECK(amount > 0),
  status TEXT NOT NULL CHECK(status IN ('pending', 'paid', 'rejected', 'voided')),
  source TEXT NOT NULL CHECK(source IN ('booster', 'staff', 'legacy')),
  payee_info TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL,
  created_by TEXT NOT NULL,
  created_by_name TEXT NOT NULL DEFAULT '',
  handled_at INTEGER,
  handled_by TEXT,
  handled_by_name TEXT NOT NULL DEFAULT '',
  handle_note TEXT NOT NULL DEFAULT '',
  voided_at INTEGER,
  voided_by TEXT,
  voided_by_name TEXT NOT NULL DEFAULT '',
  void_reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS withdrawals_by_staff ON withdrawals(staff_id, created_at DESC);
CREATE INDEX IF NOT EXISTS withdrawals_by_status ON withdrawals(status, created_at DESC);
