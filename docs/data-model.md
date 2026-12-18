# 人员数据结构（数据库 v13）

本店数据保存在数据目录下的 `shop.sqlite`（SQLite）。v4 起，人员数据分两层存放，每个字段都是真正的列，可以直接用 SQL 按条件查询。v5 起另有「顾客名册」，记录 KOOK 等渠道的顾客；v9 起新增 `kook_role_tasks` 记录 KOOK 身份组与频道权限自动同步队列。

| 层 | 角色 | 表 |
| --- | --- | --- |
| 员工账号 | 管理员、客服、打手 | `staff`；打手另有 `booster_profiles`（档案）和 `booster_games`（擅长专区） |
| 顾客 | 已注册和未注册顾客 | `users` 保存唯一业务编号，VIP 小家庭成员在 `vip_family` |
| KOOK 资料 | 顾客管理中的绑定账号、历史等级和标签 | `customer_roster` 通过 `user_id` 与顾客一对一关联 |

三类员工共用一张账号表，因为他们用同一套后台登录，管理员可以改员工角色。买家自己注册、单独登录，和员工完全分开。

所有关联都用稳定的编号（`staff.id`、`users.id`）。工号可以修改、可以清空，只用于展示和检索。

## 表结构

### `staff` 员工账号

| 列 | 说明 |
| --- | --- |
| `id` | 员工编号，如 `s1001` |
| `username` | 登录账号，唯一，不区分大小写 |
| `name` | 姓名或昵称 |
| `role` | `admin` 管理员、`cs` 客服、`booster` 打手 |
| `status` | `active` 在职、`disabled` 已停用 |
| `employee_no` | 工号，可空，大写，唯一 |
| `phone` | 内部手机号（11 位大陆手机号或空，非空时唯一；仅后台管理员与客服可见，买家端不返回） |
| `legacy_id` | 旧系统数据唯一编号，可空，唯一，用于幂等匹配导入 |
| `contact` | 联系方式（客服给买家看的） |
| `kook_id` | 绑定的 KOOK 用户 ID，可空，唯一 |
| `internal_note` | 内部备注，只有管理员能看到 |
| `password_hash` | 登录密码哈希；未开通登录的打手为空 |
| `must_change_password` | 1 = 下次登录必须改密 |
| `created_at`、`last_login_at` | 毫秒时间戳 |
| `booster_archive` | 打手转岗后保留的原展示资料，转回打手时恢复。只由程序使用 |
| `extra` | JSON 扩展字段。`offDuty` 记录本人下班标记 |

打手频道共用一张工作台卡。店铺设置的 `kook.workbench` 记录频道编号、消息编号、发布时间及置顶结果，员工表不保存个人卡片。

### `booster_profiles` 打手档案

只有角色是打手的员工才有这一行，数据库触发器会拦截其他情况。

| 列 | 说明 |
| --- | --- |
| `staff_id` | 对应 `staff.id` |
| `online` | 1 为接单中。0 时，本人工作台根据 `staff.extra.offDuty` 区分休息和下班，其他页面沿用休息状态 |
| `max_active` | 同时接单上限（1～20） |
| `rank` | 等级，从高到低：明星、魔王、PRO、顶级、技术S、技术A、娱乐 |
| `gender` | `male`、`female` 或空 |
| `bio`、`avatar` | 文字介绍、头像 |

### `booster_games` 打手擅长专区

每行一个专区，`position` 是打手选择的顺序。`category_id` 对应 `categories.id`。

### `users` 买家

| 列 | 说明 |
| --- | --- |
| `id` | 用户编号，如 `20001` |
| `username`、`nickname` | 登录名、昵称 |
| `phone`、`email`、`bio` | 未填写时为空字符串 |
| `birthday` | 核实过的生日，`MM-DD`，未填为空（NULL） |
| `status` | `active` 正常、`disabled` 限制下单 |
| `admin_remark` | 后台备注 |
| `joined_at` | 建档时间（毫秒），代管顾客开通登录后保持不变 |
| `family_locked_at`、`family_locked_count` | VIP 小家庭首次确认的时间和人数 |
| `vip_floor` | 生效中的 VIP 保底等级（0～6），由关联的顾客名册决定 |
| `password_hash`、`recovery_hash` | 密码和恢复码哈希，不要导出 |
| `extra->>'managed'` | 值为 true 时是未开通登录的代管档案，用户名形如 `kook-203`，没有可用密码 |
| `extra->>'registeredAt'` | 老顾客首次开通商城的时间。普通注册账号沿用 `joined_at` |

### `customer_roster` KOOK 资料

| 列 | 说明 |
| --- | --- |
| `id` | 内部行号，不用作顾客业务编号 |
| `user_id` | 对应 `users.id`，订单、消费、售后、会员和小家庭共用此编号 |
| `kook_name` | KOOK 昵称，可重名，可更改 |
| `kook_tag` | KOOK 角色名原文 |
| `kook_id` | KOOK 数字用户 ID，非空时唯一。VIP 授权只认已绑定的 ID |
| `vip_floor` | 历史 VIP 保底，普通顾客为 0 |
| `note`、`source` | 管理员备注和来源，例如历史名单、成员同步、代客下单 |

v11 保留已有的顾客编号和订单归属，为尚未关联的历史名单逐条建立未注册档案。商城单独注册的顾客没有 KOOK 资料也可以代下单。`customer_counters` 保存已分配编号的最大值，删除空档案后编号不复用。

代客下单可按顾客编号、KOOK ID 或昵称查找。已有同名顾客时需选定档案，确为新人可由管理员用不同的 KOOK ID 建档。VIP 等级取累计有效消费对应等级和历史保底的较高者。保底影响商城、预约、小家庭和后台等级。

管理员在「顾客管理 → 管理档案」核验 KOOK 本人并签发开通码。老顾客注册时勾选「我是老顾客」，用开通码在原编号上设置登录凭据。`customer_activations` 仅保存摘要、顾客编号、KOOK ID 和到期时间。开通码 30 分钟内有效，使用、重发、改绑或恢复备份都会使旧码失效。详见[操作和升级说明](changes/2026-12-18-customer-identity.md)。

### 订单里的人员

| 列或表 | 说明 |
| --- | --- |
| `orders.cs_id` | 最后一次派单的人。管理员代为派单时是管理员；退回待派单后仍保留上次派单人 |
| `orders.doc->>'assistedBy'` | 代客下单时记下单的员工 `{ id, name }`；买家自己下单的没有 |
| `order_details.contact_type` | 联系方式类型：`qq`、`wechat`，v7 起还有 `kook`（只用于代客下单，填顾客的 KOOK 昵称） |
| `order_assignments` | 派单记录。`ended_at` 为空的是当前派单，改派、撤回后旧记录会写上结束时间 |
| `order_events` | 处理记录。`doc->>'byId'` 是操作人，`doc->>'kind'` 是操作类型（dispatch、redispatch、accept、confirm 等） |

### KOOK 看板（v10）

服务端每 10 分钟拉一次 KOOK 服务器成员名单（每页 100 人），连同网关推送的进服、退服事件，记到下面四张表。统计表不存昵称和聊天内容。已绑定账号的展示资料由同一轮采集另存。天按北京时间切分。

| 表 | 说明 |
| --- | --- |
| `kook_member_events` | 进服 `join`、退服 `exit`、回流 `return`。`source`：`event` 网关实时事件，`list` 从名单补记；回流的 `note`：`rejoin` 退出后重进，`idle` 7 天以上没活跃后又活跃。保留 400 天 |
| `kook_member_activity` | 每人最近一次在名单里看到的入服时间、最近活跃时间。用来发现漏掉的进出和回流 |
| `kook_daily_active` | 某天有活跃的人，每人每天一行，算日活。保留 180 天 |
| `kook_guild_samples` | 每次采集的服务器人数、KOOK 在线人数（`online`）和名单里标记在线的人数（`online_members`）。保留 180 天 |

`SHOP_KOOK_STATS=off` 可关掉采集。看板启用前的日活、退出没有数据；新进按成员入服时间补算近 30 天、仍在服务器的人。

### KOOK 已绑定账号资料（v12）

`kook_profile_targets` 视图合并 `customer_roster.kook_id` 和 `staff.kook_id`，排除空值，按账号去重。打手在员工表中。一个 KOOK 账号同时有顾客和员工身份时共用一份资料，各身份的店内头像仍分别保存。

| `kook_profiles` 字段 | 用途 |
| --- | --- |
| `guild_id`、`kook_id` | 联合主键，按服务器和账号区分 |
| `source` | 显式指定的服务器或用来确定服务器的频道。修改来源后立即隐藏旧资料 |
| `nickname`、`username`、`identify_num`、`aliases` | 服务器昵称、用户名、保留前导零的编号、历次采集发现的曾用昵称 |
| `avatar` | 通过校验的 KOOK 图片地址。自传头像仍在 `users.avatar` 或 `booster_profiles.avatar` |
| `roles`、`online`、`in_guild`、`active_at` | 身份组名称、在线状态（可未知）、在服状态、最近活跃时间 |
| `synced_at`、`retry_at` | 最近更新及名单外查无头像后的下次可补查时间，毫秒时间戳 |

查询时按当前绑定关联。最后一处解绑后立即不再展示，下一轮成功采集时清理。只保存上述字段，不保存完整成员响应。身份组和在线状态仅供查看，不参与订单归属、接单开关、岗位、会员保底或授权判断。完整规则见[同步说明](changes/2026-12-18-kook-profile-sync.md)。

### KOOK 推广渠道（v10，v11 起按订单记录来源）

每个推广来源一条专属邀请链接，服务端每小时用 KOOK 的被邀请用户接口统计一次。机器人需要「创建邀请」「管理邀请」权限。

| 表 | 说明 |
| --- | --- |
| `kook_invites` | 推广渠道：邀请码、链接、来源名称 `label`、备注、`origin`（`created` 后台新建 / `imported` 导入成员已有的链接）、有效期和次数、状态，以及最近一次统计的进服 `total`、留存 `kept`、离开 `lost`、近 7/30 天进服、7 天内活跃 |
| `kook_invite_daily` | 每条链接每天的进服、留存、离开 |
| `kook_invite_members` | 记录进服时间、# 后的编号、是否离开、最近活跃。同一服务器内编号相同、进服时间相差不超过一秒且唯一匹配时确认 `user_id`（KOOK 用户 ID），标记 `verified=1`。退服后保留已确认的历史身份 |
| `kook_order_sources` | 每单一行，主键 `order_id`。下单时保存当时绑定的 `kook_id` 和已配置的 `guild_id`。确定渠道后写入唯一邀请码 `url_code` 和对应的 `joined_at` |

首获和最近回流按服务器和 KOOK 用户 ID 统计名册中的顾客。首获取最早能确认的渠道，回流只计最后一次有明确来源的再次进服。消费人数按各渠道内的商城买家去重。

每单通过 `orders.user_id` 查找下单时的 `customer_roster.kook_id`，归到建单时最近一次有效进服的渠道。邀请数据晚到时，只能按已保存的 KOOK ID 补填来源。未绑定、进服记录冲突或无法区分服务器时留空。改绑、退服、换渠道均不改变已确定的订单归属。

升级前的订单仅尝试回填下单后未变更的名册绑定。旧邀请记录保留原始 ID，并按同服成员表和进服事件核实。进服时间附近有多个候选人或缺少证据时，等待后续采集确认。

消费与 VIP 累计消费口径一致。陪玩服务首次开工后计入，退款完成从原渠道扣回。比如顾客从甲进服后下单，退服再从乙进服后又下一单，甲计首获及第一单，乙计回流及第二单。停用后继续尝试采集 30 天。机器人创建的链接同时删除，导入的链接仍保留，已归属订单继续随服务和退款状态更新。

## 查询视图

视图只读，不含内部备注、转岗归档、密码和恢复码，适合日常查数。

| 视图 | 内容 |
| --- | --- |
| `v_staff` | 全部员工，含中文角色名、是否已开通登录、北京时间的创建和最近登录时间，以及打手的接单状态和等级 |
| `v_boosters` | 打手：专区名称（按选择顺序，用顿号连接）、手上单数 `active_orders` |
| `v_buyers` | 买家：基本资料、北京时间的建档时间、保底等级、是否代管和 KOOK 资料、订单数、小家庭人数 |

## 统计口径

| 数字 | 规则 |
| --- | --- |
| 手上单数 | 当前派单（`ended_at` 为空）且订单处于待接单、待开始、进行中、待确认。售后中的单只有在售后前处于这几种状态时才计入 |
| 有空位 | 在职、已开通登录、手上单数小于接单上限 |
| 派单次数 | 按处理记录的操作人和发生时间统计，派单和改派各算一次。甲派单、乙改派：甲乙各一次，订单的派单人是乙 |
| 订单页"打手"筛选 | 当前或最终派单名单，双人单命中其中任一人即可。被改派走的人只在派单记录里能查到 |
| 生日"本月 / 下月" | 按北京时间判断，12 月的下月是 1 月，支持 02-29 |

VIP 等级和累计消费按订单实时计算（陪玩服务首次开始时计入、扣除退费），以后台显示为准，不在视图里重复计算。

## 导入 KOOK 成员名单

把 KOOK 成员整理成 xlsx（第一个工作表，含「服务器昵称」「等级或身份标签」「原始序号」三列，表头可以不在第一行），**先停止服务**再执行：

```bash
npm run kook:import -- 名单.xlsx
```

默认只预览，列出将新增的客服、打手、顾客以及跳过的人。确认无误后加 `--apply` 写入，写入前自动备份：

```bash
npm run kook:import -- 名单.xlsx --apply
```

按身份标签分类：

| 标签 | 导入为 |
| --- | --- |
| 含「客服」「售后」（或昵称含这两个词） | 客服；售后在内部备注里注明 |
| `玩神 ⋆ 明星 / 魔王 / PRO / 顶级 / 技术S / 技术A / 娱乐` | 打手，对应等级；专区先全选，接单上限 3 |
| `𝒗1`～`𝒗6` | 顾客名册，等级 1～6 |
| `玩神 ⋆ 板板` | 顾客名册，普通顾客 |
| 其他 | 跳过并在预览中列出 |

- 员工姓名去掉开头的「玩神✨」「玩神丶客服✨」等前缀和结尾的【…】（…）说明，KOOK 原昵称写进内部备注。
- 导入的员工不开通登录，由管理员在「员工与打手」里「开通登录」时设置密码；KOOK 账号也需管理员逐个绑定。
- 重复导入时，同名同角色的员工跳过。顾客仅按完整 KOOK 用户 ID 更新。旧表无 ID 时可新增唯一昵称，遇到同名且信息变动会列为待核对，原有权益保持不变。
- 机器人进了成员所在的服务器后，也可以不导表格，直接在后台「KOOK 成员」页读取成员：自动绑定员工的 KOOK 账号，给名册补 KOOK ID、按角色更新等级。步骤见 [kook-setup.md](kook-setup.md)。

## 怎样查询

推荐用免费的 [DB Browser for SQLite](https://sqlitebrowser.org/)。打开时选**只读**方式（`Open Database Read Only`），避免误改正在使用的数据。也可以先执行 `npm run db:backup`，打开备份目录里的 `shop.sqlite` 来查。

命令行（Mac 自带 sqlite3）：

```bash
sqlite3 -readonly ~/Zcube7/h5-shop/shop.sqlite
```

### 常用查询

在职且有空位的某专区打手（把 `机密` 换成专区名称）：

```sql
SELECT name, rank, active_orders, max_active, games
FROM v_boosters
WHERE status = 'active' AND has_login AND active_orders < max_active AND games LIKE '%机密%'
ORDER BY active_orders;
```

某员工本月的派单次数（北京时间本月 1 日 0 点起，左闭右开）：

```sql
SELECT count(*) AS dispatch_count, count(DISTINCT order_id) AS orders
FROM order_events
WHERE doc->>'byId' = 's1002'
  AND doc->>'kind' IN ('dispatch', 'redispatch')
  AND doc->>'at' >= (strftime('%s', datetime('now', '+8 hours', 'start of month', '-8 hours')) * 1000)
  AND doc->>'at' <  (strftime('%s', datetime('now', '+8 hours', 'start of month', '+1 month', '-8 hours')) * 1000);
```

各客服（含代为派单的管理员）作为最后派单人的订单数：

```sql
SELECT s.name, count(*) AS orders
FROM orders o JOIN staff s ON s.id = o.cs_id
GROUP BY s.id ORDER BY orders DESC;
```

本月过生日的买家（北京时间）：

```sql
SELECT id, nickname, birthday, phone
FROM v_buyers
WHERE substr(birthday, 1, 2) = strftime('%m', 'now', '+8 hours')
ORDER BY birthday;
```

查看有历史保底的顾客

```sql
SELECT id, nickname, kook_name, vip_floor FROM v_buyers WHERE vip_floor > 0 ORDER BY vip_floor DESC;
```

按工号找员工：

```sql
SELECT id, name, role_text, status FROM v_staff WHERE employee_no = 'KF-001';
```
