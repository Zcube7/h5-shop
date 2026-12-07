# 小店 · 个人 H5 商城（虚拟商品）+ 管理后台

Vue 3 + Vite。同一个项目里有两个页面：

- **商城**（`index.html`，手机端，Vant 4）：买家逛、下单、看订单。
- **管理后台**（`admin.html`，电脑端，Element Plus + ECharts）：店主管商品和卡密、处理订单和退款、看用户和 VIP 消费。

两边共用接口层和同一个假后端，后台改完，商城刷新就能看到。

## 商城

| 首页 | 分类 | 我的 |
|---|---|---|
| ![首页](docs/screenshots/home.png) | ![分类](docs/screenshots/category.png) | ![我的](docs/screenshots/mine.png) |

- **首页**：顶部轮播 banner + 公告栏（后台填了公告才显示）+ 双列商品瀑布流（滚到底自动加载）
- **分类**：左侧分类栏 + 右侧该分类的瀑布流
- **我的**：个人信息（可编辑）、VIP 等级和升级进度、订单入口（待付款 / 待发货 / 已完成 / 退款售后，带角标）、联系客服

下单流程：商品详情 → 确认订单 → 收银台（模拟支付）→ 订单详情 → 订单列表（取消、申请退款、撤销退款、再次购买）。

- **三种交付方式**：卡密（一条只卖一次，下单时锁定）、固定内容（所有买家拿同一份链接 + 提取码）、人工发货（付款后等店主在后台发货）。
- **库存**：卡密商品显示可售数，卖完显示「已售罄」；下架的商品不再出现，详情页显示「已下架」。
- **退款要审核**：买家申请（可填原因）→ 退款中（可撤销）→ 后台同意或拒绝，拒绝时买家能看到原因。超过退款期限不显示退款按钮。

## 管理后台

打开 http://localhost:4194/admin.html（或商城「我的」→「管理后台（演示）」）。演示账号 `admin`，密码 `admin123`，登录保持 7 天。

![概览](docs/screenshots/admin-dashboard.png)

| 订单详情 | 用户 |
|---|---|
| ![订单详情](docs/screenshots/admin-order.png) | ![用户](docs/screenshots/admin-users.png) |

| 用户详情 | 商品 |
|---|---|
| ![用户详情](docs/screenshots/admin-user.png) | ![商品](docs/screenshots/admin-goods.png) |

- **概览**：今日成交额、支付订单数、退款额、新增用户（和昨天同一时段比）；待发货、退款申请、库存告急三个待办，点击直达；近 7 / 30 天成交额与订单数趋势（可切表格）；热销商品 Top 10。
- **商品**：按关键词、分类、状态（在售 / 已下架 / 售罄）、交付方式筛选；批量上下架、删除（删除只是商城不再显示，历史订单不受影响）。编辑页可上传图片（浏览器里压缩到 750 宽以内）或生成占位图，设售价 / 划线价、限购、排序值、交付方式。
- **卡密库存**：粘贴或上传 txt 导入，一行一条，多字段用 `----` 或 Tab 分隔，导入前先预览有效、重复、格式错误的行；可售 / 锁定中 / 已售 / 作废统计；卡密默认打码；作废、删除、导出可售卡密。
- **订单**：按状态分页签（待发货、退款中有数量提醒），按订单号、商品、买家、下单时间筛选，导出 CSV。详情抽屉里按状态操作：取消、发货（从卡密库存发或手填内容）、退款、同意 / 拒绝退款；可写只有后台看得到的备注。
- **用户**：
  - 顶部指标：总用户、近 30 天新增、付费用户、付费率、ARPPU（付费用户人均累计消费）、复购率（买过 2 单以上的付费用户占比）。
  - VIP 分层：每档的人数、累计消费合计和占比、人均消费、近 30 天消费额和下单人数；点一行筛选下方列表。
  - 用户列表：按昵称 / ID / 手机、VIP 等级、活跃情况、状态、注册时间筛选，按累计消费、订单数、最近下单、注册时间排序，导出 CSV。
  - 用户详情：离下一级还差多少、消费概况、常买分类、近 6 个月每月消费、全部订单（点开就是订单详情）；可限制下单、写备注。
- **分类 / Banner**：新增、改名、排序、显示开关；分类下还有商品时不能删；Banner 跳转的商品已下架时标红。
- **店铺设置**：店铺名、客服联系方式、首页公告、付款时限（默认 15 分钟）、是否允许退款及期限（默认付款后 7 天）、库存告急阈值（默认 5）、VIP 门槛；假数据模式下显示本地存储用量，可恢复初始演示数据。

**VIP** 按累计消费（实付 − 已退款）自动定级：普通、VIP1、VIP2、VIP3，默认门槛 ¥100 / ¥500 / ¥2000。现在只用于统计和展示，没有折扣等权益。

## 数据

现在用的是**本地假数据**，存在浏览器的 localStorage 里，商城和后台共用：

- 第一次打开时生成演示数据：120 件商品（8 个分类）、卡密（有几件故意做成售罄或库存告急）、Banner、店铺设置，以及近半年的 81 个用户、约 400 笔历史订单（各个 VIP 等级都有人，也有注册了没买过的）。
- 商城里只有一个用户（ID 10001），「我的订单」只显示他的订单；后台里其他用户和他们的订单都是演示数据。
- 数据只在当前这个浏览器里：手机上的商城和电脑上的后台各是各的，要等接了真后端才是同一份。
- 旧版本存下的订单和个人信息会自动迁移，不会丢。
- 想从头再来：商城「我的」→「重置演示数据」，或后台「店铺设置」→「恢复初始数据」。

## 怎么跑

```bash
npm install
npm run dev        # 商城 http://localhost:4194  后台 http://localhost:4194/admin.html
npm run test       # 订单状态机、卡密、退款、VIP 与用户指标、后台接口、旧数据迁移、瀑布流分列，75 条
npm run build      # 输出 dist/index.html（商城）和 dist/admin.html（后台），可以放到任何静态托管
npm run preview    # 本地预览打包结果 http://localhost:4195
```

- 手机上看：`npm run dev -- --host`，手机和电脑连同一个 Wi-Fi，打开终端里显示的 Network 地址。
- `dist/` 不能直接双击 html 打开（浏览器不允许 file:// 加载模块脚本），要用 `npm run preview` 或放到服务器上。

## 目录

```
index.html  admin.html   商城、后台两个入口
src/
  config.js              读 .env：是否用假数据、接口前缀、支付模式
  main.js App.vue        商城：router-view + keep-alive（缓存首页、分类页）+ 底部 Tab
  router/index.js        商城路由表；meta.tabbar=true 的页面显示底部栏
  api/                   页面只调这里的函数
    transport.js         不带界面的请求层：假数据 / 真后端二选一（商城和后台共用）
    request.js           商城的统一出口，出错弹提示
    shop.js goods.js order.js user.js
  stores/                店铺信息、当前用户
  mock/                  假后端（不依赖浏览器，测试直接在 Node 里跑；换真后端后可以整个删掉）
    server.js            拼路由；每次请求先结算超时订单
    shop.js              商城接口
    admin.js             后台接口（/admin/*，除登录外都要 token）
    orders.js            订单状态机、卡密锁定 / 释放 / 售出、deliverOrder 交付
    stats.js             累计消费、VIP 定级、用户指标、概览汇总（纯函数）
    db.js                localStorage 按集合读写（h5shop:goods / orders / users …）
    seed.js demo.js      初始商品、卡密、设置；演示用户和历史订单
    migrate.js           首次打开写入初始数据；旧版本数据迁移
    placeholder.js       本地生成的 SVG 占位图
  constants/             订单状态和文案、每个状态可做的操作、VIP 等级、头像颜色
  composables/           滚动位置恢复、订单操作（列表和详情共用）、退款原因、联系客服
  components/            瀑布流、商品卡片、订单卡片、收银台、头像、退款原因弹层
  views/                 home/ category/ mine/ goods/ order/
  utils/                 金额格式和元↔分换算、瀑布流分列、复制、返回
  admin/                 管理后台
    main.js App.vue      Element Plus（中文）
    router/index.js      哈希路由 + 登录守卫
    api/                 request.js（出错弹提示，401 跳登录页）+ 各模块接口
    stores/              登录态；订单 / 用户详情抽屉（全局，哪个页面都能打开）
    layout/              左侧菜单（订单数量提醒）+ 顶栏
    components/          图表卡片、指标卡、进度条、金额输入、图片上传、VIP 标签、状态标签
    views/               Login Dashboard Categories Banners Settings
                         goods/（列表、编辑、卡密库存）orders/（列表、详情抽屉）users/（列表、详情抽屉）
    utils/charts.js      ECharts 按需引入 + 统一配色
tests/                   vitest
```

## 路由

商城（`index.html`）

| 路径 | 页面 |
|---|---|
| `#/home` | 首页 |
| `#/category?cid=c1` | 分类（cid 可选，带上就直接停在该分类） |
| `#/mine` | 我的 |
| `#/mine/profile` | 编辑个人信息 |
| `#/goods/:id` | 商品详情 |
| `#/order/confirm?goodsId=&qty=` | 确认订单 |
| `#/orders?status=pending` | 订单列表（status：all / pending / delivering / completed / aftersale） |
| `#/order/:id?pay=1` | 订单详情（带 pay=1 会自动弹出收银台） |

后台（`admin.html`）

| 路径 | 页面 |
|---|---|
| `#/login` | 登录 |
| `#/dashboard` | 概览 |
| `#/goods` · `#/goods/new` · `#/goods/:id/edit` · `#/goods/:id/cards` | 商品列表、新增、编辑、卡密库存 |
| `#/orders?status=delivering` | 订单（status 可选，带上就停在该页签） |
| `#/users` | 用户 |
| `#/categories` · `#/banners` · `#/settings` | 分类、Banner、店铺设置 |

## 订单状态

```
待付款 ──付款──▶ 已完成（卡密 / 固定内容，立即交付）
   │      └───▶ 待发货（人工发货）──后台发货──▶ 已完成
   └──取消 / 超时──▶ 已取消
待发货 / 已完成 ──买家申请──▶ 退款中 ──同意──▶ 已退款
                                 └──拒绝 / 买家撤销──▶ 回到申请前的状态
待发货 / 已完成 ──后台直接退款──▶ 已退款
```

状态值：`pending` 待付款、`delivering` 待发货、`completed` 已完成、`refunding` 退款中、`refunded` 已退款、`cancelled` 已取消。

- 金额全部用**整数分**存储和计算，只在显示时换算成元；后台输入的金额按字符串换算成分（`'19.9'` → 1990），不用浮点乘法。
- 付款成功后由 `deliverOrder()`（`src/mock/orders.js`）交付：卡密商品发下单时锁定的卡密，固定内容商品发同一份内容，人工发货的订单进待发货。
- 卡密下单时锁定，付款后变成已售并绑定订单，取消或超时放回可售，所以不会超卖。退款后卡密仍算已售（已经给出去了），订单里的交付内容标「已失效」。
- 待发货的订单随时可以申请退款，已完成的要在期限内；订单接口直接返回 `canRefund`，页面不用自己算。
- 算消费的订单：待发货、已完成、退款中；退款完成后扣回。
- 超时取消不需要定时器：每次请求先把过期的待付款订单改成已取消、放回卡密，库存数才准。
- 下单后用 `router.replace` 跳订单详情，返回时直接回到商品详情，不会回到确认页重复下单。

## 换成真后端

1. `.env` 里把 `VITE_USE_MOCK` 改成 `false`，`VITE_API_BASE` 填接口前缀（开发时可在 `vite.config.js` 配 `server.proxy` 转发）。
2. 后端按下面的约定实现接口：GET 参数走 query，POST 走 JSON body，返回 `{ code: 0, data, message }`，`code !== 0` 视为失败（前端会弹出 `message`）。后台接口带 `Authorization: Bearer <token>`，token 无效时返回 401（HTTP 状态码或 body 里的 `code` 都行），前端会跳回登录页。

商城接口

| 接口 | 参数 | 返回 data |
|---|---|---|
| `GET /shop/info` | | `{ shopName, contact, notice, refundEnabled, refundDays }` |
| `GET /banners` | | `[{ id, title, image, link: { type: 'goods'\|'category', id } }]` |
| `GET /categories` | | `[{ id, name }]`（只返回显示中的） |
| `GET /goods/feed` | `categoryId?, page, size` | `{ list, page, size, total, hasMore }` |
| `GET /goods/detail` | `id` | 商品详情（含 `images`、`description`、`notice`、`limit`、`stock`、`onSale`、`deliverTip`） |
| `POST /orders/create` | `goodsId, quantity, remark` | 待付款订单（卡密商品此时锁定卡密） |
| `POST /orders/pay` | `orderId` | 已完成或待发货的订单（含 `deliverables`）；接真支付时改成「返回支付参数」，见下 |
| `POST /orders/cancel` | `orderId` | 订单 |
| `POST /orders/refund` | `orderId, reason` | 退款中的订单 |
| `POST /orders/refund-cancel` | `orderId` | 订单（回到申请前的状态） |
| `GET /orders/list` | `status, page, size` | `{ list, page, size, total, hasMore }`，每个订单带 `canRefund` |
| `GET /orders/detail` | `id` | 订单 |
| `GET /orders/counts` | | `{ all, pending, delivering, completed, refunding, refunded, cancelled, aftersale }` |
| `GET /user/profile` / `POST /user/profile` | `nickname, avatarColor, phone, email, bio` | 个人信息，含 `vip: { level, name, spent, nextLevel, nextName, need }` |

后台接口（前缀 `/admin`）

| 分组 | 接口 |
|---|---|
| 登录 | `POST login`（`username, password` → `{ token, expireAt, name }`）· `POST logout` · `GET me` |
| 概览 | `GET dashboard`（`days`：7 / 30） |
| 商品 | `GET goods/list` · `GET goods/detail` · `POST goods/save` · `POST goods/status`（`ids, status`）· `POST goods/delete`（`ids`） |
| 卡密 | `GET cards/list` · `POST cards/preview` · `POST cards/import`（`goodsId, text, sep`）· `POST cards/void` · `POST cards/delete` · `GET cards/export` · `POST cards/generate`（仅演示） |
| 分类 / Banner | `GET categories` · `POST categories/save` · `POST categories/move`（`id, dir`）· `POST categories/delete`；`banners` 同 |
| 订单 | `GET orders/list` · `GET orders/counts` · `GET orders/detail` · `GET orders/export`；`POST orders/cancel` · `orders/deliver`（`orderId, groups` 或 `fromStock`）· `orders/refund` · `orders/review`（`orderId, approve, reason`）· `orders/remark` |
| 用户 | `GET users/overview` · `GET users/list` · `GET users/detail` · `GET users/export`；`POST users/status`（`id, status`）· `POST users/remark` |
| 设置 | `GET settings` · `POST settings` · `POST dev/reset`（仅假数据） |

- 订单操作都返回操作后的订单详情；不能做的状态跳转返回 `code` 409。
- 导出接口返回 `{ filename, text, count }`，`text` 是开头带 BOM 的 CSV，Excel 直接打开不乱码。
- 字段的具体形状以 `src/mock/shop.js`、`src/mock/admin.js` 为准（它们就是能跑的接口说明）。

3. 接真支付：把 `.env` 的 `VITE_PAY_MODE` 改成 `real`，在 `src/components/PayPanel.vue` 的 `onPay` 里改成「请求支付参数 → 拉起支付 → 轮询订单状态」；后端在支付回调里调用自己的交付逻辑（对应 mock 里的 `deliverOrder`）。页面其余部分不用动。
4. 管理员账号密码放到服务端配置里；现在的演示账号写在 `src/mock/admin.js`。

## 还没做（按需再加）

- 真后端：用 Node 服务跑同一套后端逻辑（`src/mock` 不依赖浏览器，可以原样搬过去），数据存文件或数据库，图片存服务器。这样手机上的商城和电脑上的后台才是同一份数据。
- 商城登录 / 多用户：现在商城是一个写死的用户（ID 10001）。
- VIP 权益（会员折扣、专属商品）、优惠券。
- 购物车：虚拟商品只做了「立即购买」。
- 搜索、商品收藏。
- 后台操作日志、补发 / 修改交付内容、Banner 定时上下线。

## 开发备注

- `vite.config.js` 里把 Vant 和 Element Plus 每个组件的样式入口都列进了 `optimizeDeps.include`。不列的话，开发时第一次进某个页面，Vite 发现新依赖会整页刷新一次，缓存的首页 / 分类页状态就丢了。
- `useKeepScroll` 要忽略「元素已脱离文档」时的 scroll 事件：Chrome 在页面被切走后会补发一次 scrollTop=0 的 scroll 事件，不忽略的话滚动位置会被清零。
- 后台的 `src/admin/api/request.js` 要引用路由（401 跳登录页），所以路由表里的 `AdminLayout` 必须懒加载，否则形成循环引用，热更新时报 `Cannot access 'AdminLayout' before initialization`。
- 假数据模式下 localStorage 每个网站只有约 500 万字符：上传的图片先压缩到 750 宽以内再存；占位图只存参数（色相、文字、宽高），返回数据时再生成 SVG。设置页能看到用量。
- 图表用 ECharts 6：`grid` 用 `outerBoundsMode` / `outerBoundsContain` 代替已废弃的 `containLabel`。

## 许可证

[MIT](LICENSE)。依赖的 Vue、Vant、Element Plus、Vite 等是 MIT 许可证，ECharts 是 Apache-2.0，都通过 npm 安装，不随仓库分发。商品图是代码生成的色块占位图，商品名、价格、销量、用户和订单都是随机演示数据。
