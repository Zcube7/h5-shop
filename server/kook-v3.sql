-- V3：KOOK 派单机器人。只保存事件、卡片编号和点击去重记录，不保存消息正文或群聊内容。

-- 一个 KOOK 账号只能绑定一名员工。按钮点击按此识别操作人。
ALTER TABLE staff ADD COLUMN kook_id TEXT GENERATED ALWAYS AS (doc->>'kookId') VIRTUAL;
CREATE UNIQUE INDEX staff_kook ON staff(kook_id) WHERE kook_id IS NOT NULL;

-- 与订单写入同一事务入队，提交后再发送。发送时按订单最新状态生成卡片。
CREATE TABLE kook_outbox (
  id INTEGER PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders,
  kind TEXT NOT NULL CHECK(kind IN ('created','released','dispatched','refresh')),
  version INTEGER NOT NULL,
  created_at INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK(status IN ('queued','sent','skipped','failed')),
  attempts INTEGER NOT NULL DEFAULT 0,
  next_at INTEGER NOT NULL,
  last_error TEXT,
  sent_at INTEGER,
  UNIQUE(order_id, kind, version)
);
CREATE INDEX kook_due ON kook_outbox(status, next_at);

-- 已发出的卡片。点击必须来自这里记录的卡片，订单变化后据此更新原卡片。
CREATE TABLE kook_cards (
  msg_id TEXT PRIMARY KEY,
  order_id TEXT NOT NULL REFERENCES orders,
  kind TEXT NOT NULL CHECK(kind IN ('created','released','dispatched')),
  channel_id TEXT NOT NULL,
  version INTEGER NOT NULL,
  ref INTEGER NOT NULL,              -- 对应的下单、开放报名或派单时间，判断卡片是否仍是当前这一轮
  digest TEXT NOT NULL,              -- 上次发出的内容摘要，内容不变就不重复更新
  sent_at INTEGER NOT NULL,
  closed INTEGER NOT NULL DEFAULT 0 CHECK(closed IN (0,1))
);
CREATE INDEX kook_cards_by_order ON kook_cards(order_id, closed);

-- 按 KOOK 事件编号去重，断线重连后重复送达的点击只执行一次。
CREATE TABLE kook_clicks (
  event_id TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
