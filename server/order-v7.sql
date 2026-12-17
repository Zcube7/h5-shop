-- V7：联系方式新增 KOOK（客服在后台代客下单时填写顾客的 KOOK 昵称）。SQLite 不能修改 CHECK，只能重建表。
CREATE TABLE order_details_v7 (
  order_id TEXT PRIMARY KEY REFERENCES orders, contact_type TEXT NOT NULL CHECK(contact_type IN ('qq','wechat','kook')),
  contact TEXT NOT NULL, game_id TEXT NOT NULL, team_code TEXT, form TEXT NOT NULL, remark TEXT NOT NULL
);
INSERT INTO order_details_v7(order_id,contact_type,contact,game_id,team_code,form,remark)
  SELECT order_id,contact_type,contact,game_id,team_code,form,remark FROM order_details;
DROP TABLE order_details;
ALTER TABLE order_details_v7 RENAME TO order_details;
