# 三角洲行动 · H5 陪玩商城与管理后台

[手机商城](https://zcube7.github.io/h5-shop/) · [管理后台](https://zcube7.github.io/h5-shop/admin.html) · [客服派单台](https://zcube7.github.io/h5-shop/admin.html?as=kefu1) · [打手工作台](https://zcube7.github.io/h5-shop/admin.html?as=dashou1)

商城和后台基于 Vue 3 与 Vite。买家在商城选择服务、填写资料并提交订单。客服派单，打手接单后，客服在线下收款并开始服务。打手提交报单，由管理员核对后确认完成或驳回。

**首次体验从零笔订单开始。** 在同一个浏览器打开商城和后台，先在商城提交一笔预约，再切换到客服派单台查看。预览站只在当前浏览器保存数据，请使用虚构资料。多人联调见[本机共享后台说明](docs/dispatch-setup.md)。

升级到新版后，首次打开商城或后台会自动清理示例订单、示例买家和关联截图，保留自行提交的订单、员工、商品和虚拟销量。无需手动重置数据。

## 陪玩接单（演示版）

后台有三种角色，各自的权限如下。

| 角色 | 演示账号（密码） | 登录后首页 | 能做什么 |
|---|---|---|---|
| 管理员 | `admin`（admin123） | 概览 | 全部功能，包括核对报单、确认完成或驳回报单、修改订单类型和分成、停用或启用员工 |
| 客服 | `kefu1`、`kefu2`（kefu123） | 派单台 | 管理商品和打手资料、派单和改派、线下收款后开始服务、处理售后 |
| 打手 | `dashou1` ～ `dashou6`（dashou123） | 我的接单 | 编辑本人资料、管理固排、在大厅报名、切换接单状态、接单、拒单、报单、退单、查看本月收入 |

- **切换角色**：顶栏「切换角色」一键换成别的演示账号（整页刷新）。也可以直接发链接：`admin.html?as=kefu1`、`admin.html?as=dashou1`，打开就是这个角色。
- **陪玩流程**从买家提交资料开始，依次由客服派单、打手接单、客服线下收款。客服点「开始服务」后打手开工。商城和后台均不收取费用，也不登记收款。
- **报单核对**仅限管理员。服务结束后打手报单，管理员核对后确认完成或填写原因驳回。驳回后由打手继续服务并重新报单。若原打手已停用，订单退回待派单。买家售后仍由客服跟进。
- **下单信息**分为「打手可见」（区服、昵称、段位）、「开始服务后可见」（代练用的游戏账号密码，订单结束自动清除）和「仅客服」（QQ / 微信）。打手接单后等待客服开始期间，看不到游戏账号和密码。买家昵称、手机号和处理记录也不向打手展示。
- **搜索打手**。商城下单、客服派单和改派时，输入部分昵称即可筛选。英文不区分大小写。换关键词或清空搜索不影响已选名单，可以分别搜索并选中两人。
- **派单台**可按待派单、待接单、待开始、进行中和待确认筛选，支持组合查询打手和关键词。点击打手可查看相关意向和实际派单。点订单号复制，点商品查看详情。「只看我负责的」仍显示公共待派单。
- **派单与改派**支持选择 1 或 2 名不同的打手。客服或管理员可以从「派单台」或「订单」详情进入，点击行或勾选人选。买家的意向人选会优先勾选。买家留言仅客服和管理员可见，另填的派单备注对所选打手可见。
- **双人订单**需要两名打手分别接单。第一人接单后可以查看队友进度，接齐后等待客服点「开始服务」。任一人都可以代表两人报单，管理员只需确认一次。拒单、退单和撤回都会让整单回到待派单。改派后所有人都要重新接单。
- **打手收入**按订单金额乘以分成比例计算，管理员确认完成时计入当月。默认「类型1」分成 80%（陪玩、教学），「类型2」分成 20%（代练、代打）。管理员能在订单详情里修改类型和比例。双人订单按订单总分成均分，余下的 1 分归第一位选中的打手。个人各计一单，店铺只计一单。
- **等待时间**：待派单、待接单、待确认超过 30 分钟标黄、超过 2 小时标红。
- 后台接口按角色检查权限，越权返回 403。打手能在大厅查看开放报名的订单摘要，只有获派后才能查看本轮订单详情和处理订单。

### 固排、抢单与播报

1. 在「我的接单」或「抢单大厅」点「邀请打手」，搜索昵称并邀请。对方可接受或拒绝，发送人可撤回。每人可有一名固排，也可保持单人。任意一方解绑会撤销未派单的组队报名，已派订单继续处理。固排与买家 VIP 小家庭相互独立。
2. 新预约直接进入待派单，默认不在抢单大厅展示。客服可直接派单，也可以点「开放报名」先征集人选。单陪默认需要 1 人，其他默认 2 人。客服可在派单台调整人数，买家已指定两人或有整组报名时不能缩减为 1 人。
3. 打手可以单人报名，也可以一人代表固排两人报名。组内双方可查看或撤回组队报名。多组可同时报名，打手端显示报名人数、订单状态和本人及固排的相关信息。客服点「人报名」查看具体名单，可整组选中固排或手动选人。派出后在「我的接单」确认，订单退回后以大厅开放情况为准。
4. 派单台顶部「固排搭档」汇总已接受邀请的组合，未报名或休息中的打手也会显示。派单与改派时，候选人姓名下显示当前搭档。紫色「固排」表示两名打手的关系，金色「小窝成员」表示这位买家的 VIP 小家庭成员。单人报名和单人派单不会自动带上搭档。
5. 客服点「复制播报」，粘贴到打手群后手动 @ 对应成员并发送。未指定时提醒全体，双人单只指定一人时同时提醒全体和指定人，名额指定满时只提醒指定人。链接不含登录参数，打手用自己的账号登录后打开原单。参见[手动播报、本机演练和部署清单](docs/dispatch-setup.md)。

GitHub Pages 和普通开发模式的数据保存在当前浏览器。可在同一浏览器切换角色体验流程，不可跨设备同步，也不能用作真实账号的权限隔离。初次打开时派单台为空。要比较不同的打手指定方式，可在商城分别提交不指定、指定一人和指定两人的预约。

**本机多人联调**可运行 `npm run dev:shared`。先在[商城](http://127.0.0.1:4196/)提交一笔预约，再用独立浏览器配置打开[派单台](http://127.0.0.1:4196/admin.html#/work)和[抢单大厅](http://127.0.0.1:4196/admin.html#/b/hall)。用 `kefu1` 为新预约开放报名，再用 `dashou1` 和 `dashou2` 测试组队报名及双人接单。服务只监听本机回环地址，各账号共用进程内数据，停止后清空。请勿用于真实订单。

**体验预约**。在同一浏览器、同一站点打开商城和后台两个标签页。商城进入服务详情，点「下单」，选择价位和数量，再点「下单」可选 1～2 名意向打手，也可保留「不指定」。从「选人」进入时会预选第一人，可继续添加第二人。再次点击已选打手可取消，点击「不指定」清空。任选一名符合小窝优惠条件的打手即可享受对应折扣，两人符合时仅计算一次。

未编辑过的海报商品默认可选填游戏区服、昵称和 QQ / 微信。只有客服和管理员能在后台看到联系方式。演示时请使用虚构资料。

填好资料点「提交订单」，在「我的 → 进行中」查看进度。首次开工前的待派单可以取消。客服派出后，打手接齐进入「待开始」。客服在线下自行处理收款后，点「开始服务」，这时才计入 VIP 消费和销量。退回后重派不会重复计入。

机器人目前尚未接入。准备测试频道时可按 [KOOK 机器人创建和授权步骤](docs/kook-setup.md) 操作。

演示数据保存在本机浏览器，**请只用虚构资料**。订单界面隐藏账号类字段，浏览器存储里的演示订单在服务期间仍含原文。

## 商城

| 板块 | 玩法 | 商品归属 |
|---|---|---|
| 烽火地带 | 机密、绝密、纵横巅峰赛、黑潮爆破、三三 | 每件商品归入一种玩法 |
| 全面战场 | 直接展示服务 | 商品归入全面战场 |

- **推荐**展示轮播图、公告和推荐服务。点击轮播图可直接打开对应专区。
- **专区**按板块切换。回到烽火地带时恢复上次选择，详情里的「所属玩法」可返回相应列表。
- **选人**支持按昵称、专区和男神或女神筛选。点头像查看完整介绍，点「立即下单」选择该打手可接的服务。订单会预选这名打手，可改选或取消指定。打赏暂未开放。
- **打手管理**可从客服的「打手」或管理员的「员工与打手」进入。点「新增打手」或「编辑资料」，填写昵称并至少选择一个擅长专区。可上传头像、选择性别、填写等级和文字介绍，并切换接单状态。头像自动居中裁成正方形，点「恢复默认」可换回系统头像。
- **打手等级**从高到低依次为魔王、PRO、顶级、技术S、技术A、娱乐。派单时优先匹配擅长的玩法、在线状态和剩余接单名额，条件相同时按等级排序。点击「等级」列头可让全部候选人按等级排列，再点一次恢复默认顺序。旧档案中不属于这六档的等级显示为未设置，可在编辑资料时重新选择。
- **打手本人**登录后，在「我的接单」顶部点击「编辑个人资料」，可以修改自己的头像、昵称、性别、等级、文字介绍、擅长专区和接单状态。保存后同步到商城和后台。打手不能新增人员或编辑他人资料。
- **展示与登录**分开管理。打手所属专区有可购买的服务时，资料会出现在商城「选人」页。休息或接单已满时不可预约。新资料默认未开通后台登录，需要使用打手工作台时由管理员在列表点「开通登录」设置密码。编辑资料不改变打手编号、已有订单的意向打手记录或 VIP 小窝绑定。
- **我的**展示个人信息、VIP 等级、升级进度和订单入口。「进行中」包括待安排、待接单、待开始、服务中、核对中和待发货。有普通虚拟商品待付款时才显示「待付款」入口。

真人服务使用两步预约弹窗。卡密等其他虚拟商品保留原确认订单页和模拟收银台。

- **真人服务**可按单、小时或局计费。下单时按各自配置收集资料，每项最多 50 个字。再次购买须重新选择价位及打手，按最新商品与会员规则报价。
- **订单进度**显示当前步骤、买家可见的处理记录和负责客服的联系方式。服务开始后可按店铺规则申请售后，未完成的服务会暂停，撤销申请或审核未通过时恢复处理。涉及退费时，由客服联系买家线下处理。
- **普通虚拟商品**支持卡密（一条只卖一次，下单时锁定）、固定内容（所有买家拿同一份链接和提取码）和人工发货。
- **库存**：卡密商品显示可售数，卖完显示「已售罄」；下架的商品不再出现，详情页显示「已下架」。
- **退款要审核**：买家申请（可填原因）→ 退款中（可撤销）→ 后台同意或拒绝，拒绝时买家能看到原因。超过退款期限不显示退款按钮。

## 管理后台

本地运行后打开[管理后台](http://localhost:4194/admin.html)，也可从商城「我的」进入。店主演示账号为 `admin`，密码为 `admin123`，登录保持 7 天。下图为尚未下单时的初始界面。

![概览](docs/screenshots/admin-dashboard.png)

| 订单列表 | 用户 |
|---|---|
| ![空订单列表](docs/screenshots/admin-order.png) | ![用户](docs/screenshots/admin-users.png) |

| 用户详情 | 商品 |
|---|---|
| ![用户详情](docs/screenshots/admin-user.png) | ![商品](docs/screenshots/admin-goods.png) |

- **概览**展示今日成交额、成交订单数、退款额和新增用户，支持与昨天同一时段对比。可查看待发货、退款申请和库存告急事项，以及近 7 / 30 天成交趋势和热销商品 Top 10。
- **商品**支持按关键词、分类、状态、交付方式筛选。管理员和客服都能上传封面和详情图、配置单价或分组价位、设置限购、修改排序和批量上下架。排序数字越大越靠前。删除、卡密库存管理和分成类型变更仅开放给管理员。
- **卡密库存**：粘贴或上传 txt 导入，一行一条，多字段用 `----` 或 Tab 分隔，导入前先预览有效、重复、格式错误的行；可售 / 锁定中 / 已售 / 作废统计；卡密默认打码；作废、删除、导出可售卡密。
- **订单**：按状态分页签（待发货、退款中有数量提醒），按订单号、商品、买家、下单时间筛选，导出 CSV。详情抽屉里按状态操作：取消、发货（从卡密库存发或手填内容）、退款、同意 / 拒绝退款；可写只有后台看得到的备注。
- **用户**：
  - 顶部指标：总用户、近 30 天新增、付费用户、付费率、ARPPU（付费用户人均累计消费）、复购率（买过 2 单以上的付费用户占比）。
  - VIP 分层：每档的人数、累计消费合计和占比、人均消费、近 30 天消费额和下单人数；点一行筛选下方列表。
  - 用户列表：按昵称 / ID / 手机、VIP 等级、活跃情况、状态、注册时间筛选，按累计消费、订单数、最近下单、注册时间排序，导出 CSV。
  - 用户详情：离下一级还差多少、消费概况、常买分类、近 6 个月每月消费、全部订单（点开就是订单详情）；可限制下单、写备注。
- **玩法与轮播**。固定分类可在后台显示或隐藏，隐藏时关联商品及其轮播入口一起隐藏。轮播支持增删、编辑和排序。
- **店铺设置**可修改店铺名、客服联系方式、首页公告、普通虚拟商品的付款时限（默认 15 分钟）、售后开关和期限（默认完成后 7 天）、库存告急阈值（默认 5）和 VIP 门槛。假数据模式下显示本地存储用量，可恢复初始演示数据。

**VIP 权益**在「我的」和商品详情均有入口。按累计消费扣除退款后定级，陪玩订单从首次开始服务时计入，VIP1 至 VIP6 默认门槛依次为 3000、5000、10000、20000、50000、80000 元。管理员可在设置里调整门槛，在用户详情登记已核实的生日月日与小窝打手。

- **VIP 小家庭**在「我的 → VIP 权益」中设置。达到 VIP1 后，首次选择两名打手并二次确认。VIP1 至 VIP6 的总名额依次为 2、4、8、14、20、30 人。升级后可一次或分批追加，预览更高等级不会解锁名额。
- **名单固定**后，玩家、客服和管理员都不能删除或更换玩家确认的成员。管理员先前登记的打手仍占用名额，玩家可以直接把他们选为固定成员。退款降级保留完整名单，优惠按当前等级取最先加入的成员。升级恢复名额后可继续添加。
- **客服查看**可在后台「VIP 小家庭」按用户 ID、用户昵称或打手昵称查询。用户详情和派单时也能看到已固定成员。小家庭名单只为派单提供参考，每笔订单仍选 1 至 2 名打手。
- 商品和各价位可分别设置最低等级，购买时取较高者。每单上限、商品累计上限、单个价位的累计、每日、每周上限同时生效。提交订单即占名额，取消或退款完成会释放。按本地时间零点换日，每周一零点换周。
- 商品和价位按趣味单、全价陪玩、其他分类。价位可单独覆盖商品类型。系统按等级与玩法计算每周趣味单、小窝指定、全价单和已登记的生日优惠，折扣不叠加，按单价四舍五入到分。118 元首单体验、268 元周体验的重置额度分别绑定绝密价目表原价位 `p01` 和 `p03`。
- 管理员可关闭商品会员优惠。VIP 在待派单队列优先，组内先到先派。定制、专属频道、赛季礼遇等由客服跟进。

## 数据

现在用的是**本地假数据**，存在浏览器的 localStorage 里，商城和后台共用：

- 初始商城展示机密 28 件、绝密 37 件，纵横巅峰赛、黑潮爆破和三三各 1 件海报商品，全面战场 3 件演示服务。销量以固定种子生成，新预约首次开始服务时增加销量，售后通过后扣回。目录在 `src/constants/catalog.js`，演示服务在 `src/mock/seed.js`。
- 海报清单在 `src/mock/posters.js`，初始价位在 `posterPricing.js`、`secretPrices.js` 和 `topPrices.js`，图片在 `public/products/`。机密第 17 张与第 1 张内容相同，默认下架。海报文字与后台价格分别维护，修改价位时请同时检查海报。绝密第 09 张有三档未明确标注人民币价格，第 20 张有一项浮动计费，未录作固定价位。
- 新建或重置后只有当前商城顾客 `10001`，初始订单为 0 笔。系统不再自动生成示例买家、订单或关联的派单和报单记录。
- 保留 9 个初始员工账号、72 件商品（默认上架 71 件）和虚拟销量。初始销量不计入订单统计或顾客的 VIP 消费。旧版升级会清理系统生成的示例订单、示例买家和关联记录，保留自行提交的订单。
- 数据只在当前这个浏览器里：手机上的商城和电脑上的后台各是各的，要等接了真后端才是同一份。
- 多游戏版升级时，旧目录保存在本机的 `h5shop:catalogV3`。沿用店铺设置、员工账号、买家 10001 的资料和自行提交的订单，已下架商品的未付款订单自动取消。已经使用三种烽火玩法的版本只补充黑潮爆破和三三，保留原订单与商品设置。
- **手动重置会清空自建订单及店铺改动。** 只有打算恢复整个初始店铺时，才使用商城「我的 → 重置演示数据」或后台「店铺设置 → 恢复初始数据」。

## 怎么跑

```bash
npm install
npm run dev        # 商城 http://localhost:4194  后台 http://localhost:4194/admin.html
npm run dev:shared # 本机多浏览器共享演示数据 http://127.0.0.1:4196/admin.html
npm run test       # 买家下单与状态显示、订单流转、卡密、退款、VIP、后台接口、数据迁移、瀑布流、陪玩派单与角色权限
npm run build      # 输出 dist/index.html（商城）和 dist/admin.html（后台），可以放到任何静态托管
npm run preview    # 本地预览打包结果 http://localhost:4195
npm run deploy     # 打包并发布到 GitHub Pages（gh-pages 分支），见下面「在别的电脑上改」
```

需要 Node 22.12 或更新的版本（测试框架 vitest 的要求；只跑页面的话 Node 20.19 也行）。

- 手机上看：`npm run dev -- --host`，手机和电脑连同一个 Wi-Fi，打开终端里显示的 Network 地址。
- `dist/` 不能直接双击 html 打开（浏览器不允许 file:// 加载模块脚本），要用 `npm run preview` 或放到服务器上。

## 在别的电脑上改

代码在 GitHub 仓库 <https://github.com/Zcube7/h5-shop>，`main` 分支是源码，`gh-pages` 分支是打包好的网页（自动生成，别手改）。

第一次在一台新电脑上：

```bash
git clone https://github.com/Zcube7/h5-shop.git
cd h5-shop
npm install
git config user.name "Zcube7"
git config user.email "165349656+Zcube7@users.noreply.github.com"
```

- 身份只设在这个仓库里（不加 `--global`）。公司电脑上全局身份往往是公司邮箱，这样设不会把公司邮箱带进这个公开仓库。
- 第一次推送时会弹窗让你登录 GitHub，用 Zcube7 账号登录。没弹窗、直接报权限错误的话，装 GitHub CLI 后运行 `gh auth login`。

日常：

```bash
git pull            # 先拿到别的电脑上推的改动
npm run dev         # 改代码、看效果
npm run test
git add -A
git commit -m "改了什么"
git push            # 源码推到 main
npm run deploy      # 想让在线预览也更新，再发布一次
```

- 换电脑前记得先 `git push`，到另一台先 `git pull`，两边不要同时改同一个文件。
- `npm run deploy` 每次把 `gh-pages` 整个换成这次的打包结果，推完一般 1 分钟内生效：<https://zcube7.github.io/h5-shop/admin.html>。仓库的 Pages 已经设成从 `gh-pages` 分支发布，不用再设。
- 演示数据存在各自浏览器里，不跟着代码走：换电脑、换浏览器看到的都是一份新的演示数据。

## 目录

```
index.html  admin.html   商城、后台两个入口
scripts/deploy-pages.mjs 把 dist/ 发布到 gh-pages 分支（npm run deploy）
src/
  config.js              读 .env：是否用假数据、接口前缀、支付模式
  main.js App.vue        商城路由与底部导航，缓存推荐、专区和选人页
  router/index.js        商城路由表；meta.tabbar=true 的页面显示底部栏
  api/                   页面只调这里的函数
    transport.js         不带界面的请求层：假数据 / 真后端二选一（商城和后台共用）
    request.js           商城的统一出口，出错弹提示
    shop.js goods.js order.js user.js
  stores/                店铺信息、当前用户
  mock/                  假后端（不依赖浏览器，测试直接在 Node 里跑；换真后端后可以整个删掉）
    server.js            拼路由；每次请求先结算超时订单
    shop.js              商城接口
    admin.js             后台接口（/admin/*，除登录外都要 token；每条路由声明哪些角色能用）
    staff.js work.js     员工和登录会话；派单台、打手工作台、派单 / 接单 / 报单等接口
    partners.js hall.js  固排、组队报名和大厅的分角色数据
    views.js             订单按角色裁剪字段（管理员客服 / 打手 / 买家各一份白名单），算出可做的操作
    sha256.js            纯 JS 的 SHA-256（员工密码加盐哈希）
    orders.js            订单状态机、卡密锁定 / 释放 / 售出、deliverOrder 交付
    stats.js             累计消费、VIP 定级、用户指标、概览汇总（纯函数）
    db.js                localStorage 按集合读写（h5shop:goods / orders / users …）
    seed.js demo.js      初始商品、设置、员工和当前商城顾客 10001
    demoCatalog.js       旧版示例订单与关联资料
    migrate.js           首次打开写入初始数据；旧版本数据迁移
    placeholder.js       本地生成的 SVG 占位图
  constants/             订单状态和文案、每个状态可做的操作、VIP 等级、头像颜色
  composables/           滚动位置恢复、订单操作（列表和详情共用）、退款原因、联系客服
  components/            瀑布流、商品卡片、订单卡片、收银台、头像、退款原因弹层
  views/                 home/ category/ boosters/ mine/ goods/ order/
  utils/                 金额格式和元↔分换算、瀑布流分列、复制、返回
  admin/                 管理后台
    main.js App.vue      Element Plus（中文）
    router/index.js      哈希路由 + 登录守卫（没权限的页面跳回这个角色的首页）
    roles.js             角色 → 菜单配置
    utils/demo.js        演示账号登录、切换角色、?as= 链接
    api/                 request.js（出错弹提示，401 跳登录页）+ 各模块接口
    stores/              登录态；订单 / 用户详情抽屉（全局，哪个页面都能打开）
    layout/              左侧菜单（订单数量提醒）+ 顶栏
    components/          图表卡片、指标卡、进度条、金额输入、图片上传、VIP 标签、状态标签
    views/               Login Dashboard Categories Banners Settings
                         work/（派单台、派单弹窗、打手的我的接单）staff/（员工）
                         goods/（列表、编辑、卡密库存）orders/（列表、详情抽屉）users/（列表、详情抽屉）
    utils/charts.js      ECharts 按需引入 + 统一配色
tests/                   vitest
```

## 路由

商城（`index.html`）

| 路径 | 页面 |
|---|---|
| `#/home` | 推荐 |
| `#/category?cid=df-secret` | 专区。按上表顺序依次为 `df-secret`、`df-top`、`df-peak`、`df-blast`、`df-trio`、`df-war` |
| `#/boosters` | 选人，查看打手与可接服务 |
| `#/mine` | 我的 |
| `#/mine/profile` | 编辑个人信息 |
| `#/goods/:id` | 商品详情 |
| `#/mine/vip` | 会员等级、权益明细和可放大的完整海报 |
| `#/order/confirm?goodsId=&qty=` | 确认订单 |
| `#/orders?status=ongoing` | 订单列表（status 可选 all / pending / ongoing / completed / aftersale） |
| `#/order/:id?pay=1` | 订单详情，预约单会忽略 pay 参数 |

后台（`admin.html`）

| 路径 | 页面 |
|---|---|
| `#/login` | 登录（下面有演示账号按钮） |
| `#/dashboard` | 概览（管理员） |
| `#/work` | 派单台（管理员、客服） |
| `#/b/work` | 我的接单（打手） |
| `#/b/hall`、`#/b/hall/:orderId` | 抢单大厅、播报单详情（打手） |
| `#/staff` | 管理员和客服均可管理打手资料，管理员另可开通登录、停用和启用员工 |
| `#/goods` · `#/goods/new` · `#/goods/:id/edit` · `#/goods/:id/cards` | 商品列表、新增、编辑、卡密库存 |
| `#/orders?status=delivering` | 订单（status 可选，带上就停在该页签） |
| `#/users` | 用户 |
| `#/families` | VIP 小家庭，客服和管理员可查询固定名单 |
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

陪玩 / 代练（服务类商品）：

```
提交预约 ──▶ 待派单（可直接派单，也可先开放报名）
待派单 ──客服派单──▶ 待接单 ──全部接单──▶ 待开始 ──客服线下收款后点「开始服务」──▶ 进行中
进行中 ──打手报单──▶ 待确认 ──管理员核对并确认──▶ 已完成
待接单 ──打手拒单──▶ 待派单        待接单 ──客服改派──▶ 待接单（新组合重新接单）
待接单 / 待开始 / 进行中 ──客服撤回──▶ 待派单        待确认 ──管理员驳回报单──▶ 进行中
未开工的待派单 ──买家取消──▶ 已取消
服务首次开始后 ──买家申请售后──▶ 等待审核（涉及退费由客服线下处理）
```

状态值：`pending` 待付款、`delivering` 待发货、`dispatching` 待派单、`assigned` 待接单、`awaitingStart` 待开始、`serving` 进行中、`confirming` 待确认、`completed` 已完成、`refunding` 退款中、`refunded` 已退款、`cancelled` 已取消。

- 金额全部用**整数分**存储和计算，只在显示时换算成元；后台输入的金额按字符串换算成分（`'19.9'` → 1990），不用浮点乘法。
- 陪玩服务提交后直接等待客服派单。普通虚拟商品模拟付款后由 `deliverOrder()`（`src/mock/orders.js`）处理，卡密商品交付下单时锁定的卡密，固定内容商品发同一份内容，人工发货订单进待发货。
- 卡密下单时锁定，付款后变成已售并绑定订单，取消或超时放回可售，所以不会超卖。退款后卡密仍算已售（已经给出去了），订单里的交付内容标「已失效」。
- 订单接口通过 `canCancel`、`canRefund` 返回取消和售后资格。已完成订单的申请时间受店铺售后期限限制。
- 陪玩服务首次开始后计入消费，普通虚拟商品在模拟付款后计入消费。申请售后期间保留原消费，审核通过后扣回。
- 超时取消不需要定时器：每次请求先把过期的待付款订单改成已取消、放回卡密，库存数才准。
- 陪玩预约提交后从商品页直接进入订单详情。普通虚拟商品下单后用 `router.replace` 跳订单详情，避免返回确认页重复下单。

## 换成真后端

1. `.env` 里把 `VITE_USE_MOCK` 改成 `false`，`VITE_API_BASE` 填接口前缀（开发时可在 `vite.config.js` 配 `server.proxy` 转发）。
2. 后端按下面的约定实现接口：GET 参数走 query，POST 走 JSON body，返回 `{ code: 0, data, message }`，`code !== 0` 视为失败（前端会弹出 `message`）。后台接口带 `Authorization: Bearer <token>`，token 无效时返回 401（HTTP 状态码或 body 里的 `code` 都行），前端会跳回登录页。

商城接口

| 接口 | 参数 | 返回 data |
|---|---|---|
| `GET /shop/info` | | `{ shopName, contact, notice, refundEnabled, refundDays }` |
| `GET /banners` | | `[{ id, title, image, link: { type: 'goods'\|'category', id } }]` |
| `GET /categories` | | `[{ id, name, sectionId, sectionName, label }]`（只返回显示中的玩法） |
| `GET /boosters` | | 已启用的打手及公开资料、专区和当前接单状态 |
| `GET /goods/feed` | `sectionId?, categoryId?, boosterId?, page, size` | `{ list, page, size, total, hasMore }`。指定打手时仅返回其当前可接的服务 |
| `GET /goods/detail` | `id` | 商品详情（含 `deliverMode`、`unit`、`min`、`limit`、`stock`、`deliverTip`、`form: [{ label, required, visible }]`） |
| `POST /orders/create` | `goodsId, quantity, remark, form, optionId, preferredBoosterIds, expectedAmount` | 意向打手传 0～2 个不同编号，兼容旧参数 `preferredBoosterId`。服务端逐人校验并按选择顺序返回 `preferredBoosters`，重新核对预期总价（分）。陪玩预约直接返回 `dispatching` |
| `POST /orders/pay` | `orderId` | 普通虚拟商品模拟支付，返回待发货或已完成。线下服务不调用此接口 |
| `POST /orders/cancel` | `orderId` | 订单 |
| `POST /orders/refund` | `orderId, reason` | 退款中的订单 |
| `POST /orders/refund-cancel` | `orderId` | 订单（回到申请前的状态） |
| `GET /orders/list` | `status, page, size` | `{ list, page, size, total, hasMore }`，每个订单带 `canCancel`、`canRefund` |
| `GET /orders/detail` | `id` | 买家订单，含 `form`、`events`，服务单另有 `offlineService`、`startedAt`、负责客服 `cs` 和确认后的结果 `report` |
| `GET /orders/counts` | | 各状态数量和 `all`、`ongoing`、`aftersale` 汇总数量 |
| `GET /user/profile` / `POST /user/profile` | `nickname, avatarColor, phone, email, bio` | 个人信息，含 `vip: { level, name, spent, nextLevel, nextName, need }` |
| `GET /user/vip-family` | | 当前等级、总名额、剩余名额、已确认成员和可选打手 |
| `POST /user/vip-family` | `boosterIds` | 仅提交本次新增的打手编号。提交时重新核对当前用户、消费、名额和打手状态 |

后台接口（前缀 `/admin`）

| 分组 | 接口 |
|---|---|
| 登录 | `POST login`（`username, password` → `{ token, expireAt, name, role }`）· `POST logout` · `GET me` · `POST me/status`（打手切换接单状态） · `POST me/profile`（打手编辑本人资料，无需传员工编号） |
| 员工 | `GET staff/list` · `GET games` · `POST staff/booster`（管理员、客服管理打手资料） · `POST staff/status` · `POST staff/reset-password`（后两项仅管理员） |
| 固排 | `GET booster/partner` · `POST booster/partner/invite`、`cancel`、`unbind`（传 `boosterId`）· `respond`（另传布尔值 `accept`） |
| 服务预约 | `POST orders/release` 开放报名（`orderId, size, expectedAmount`，金额单位为分）· `POST orders/start` 开始服务（`orderId, expectedAssignment: { status, stateAt, ids }`，核对本轮派单状态、时间和打手编号） |
| 抢单 | `GET booster/hall`（可选 `orderId`）· `POST booster/hall/apply`（`orderId`、`mode` 为 `solo` 或 `pair`，组队另传 `partnerId`）· `POST booster/hall/withdraw`（`orderId`）· `POST orders/hall-size`（客服或管理员传 `orderId, size`） |
| 派单 | `GET workbench/cs` · `GET booster/workbench` · `GET booster/orders`（`month`） · `POST orders/dispatch`（`orderId, boosterIds, note`，派单和改派共用，传 1～2 个编号，旧版仍可单传 `boosterId`） · `withdraw` · `accept` · `decline` · `report`（`orderId, text, images`） · `give-up` · `split`（`orderId, orderType, ratio`） |
| 核对报单（仅管理员） | `POST orders/confirm` 确认完成（`orderId`）· `POST orders/reject-report` 驳回报单（`orderId, reason`） |
| 概览 | `GET dashboard`（`days`：7 / 30） |
| 商品 | `GET goods/config` · `GET goods/list` · `GET goods/detail` · `POST goods/save` · `POST goods/sort` · `POST goods/status` · `POST goods/delete` |
| 会员档案 | `GET users/perks` · `POST users/perks`（仅管理员） |
| VIP 小家庭 | `GET families`（`keyword, page, size`，客服和管理员可读，按最近确认时间倒序） |
| 卡密 | `GET cards/list` · `POST cards/preview` · `POST cards/import`（`goodsId, text, sep`）· `POST cards/void` · `POST cards/delete` · `GET cards/export` · `POST cards/generate`（仅演示） |
| 分类 / Banner | `GET categories` · `POST categories/save`（`id, visible`）· `GET banners` · `POST banners/save` · `POST banners/move` · `POST banners/delete` |
| 订单 | `GET orders/list` · `GET orders/counts` · `GET orders/detail` · `GET orders/export`；`POST orders/cancel` · `orders/deliver`（`orderId, groups` 或 `fromStock`）· `orders/refund` · `orders/review`（`orderId, approve, reason`）· `orders/remark` |
| 用户 | `GET users/overview` · `GET users/list` · `GET users/detail` · `GET users/export`；`POST users/status`（`id, status`）· `POST users/remark` |
| 设置 | `GET settings` · `POST settings` · `POST dev/reset`（仅假数据） |

- 订单操作都返回操作后的订单详情；不能做的状态跳转返回 `code` 409。
- 导出接口返回 `{ filename, text, count }`，`text` 是开头带 BOM 的 CSV，Excel 直接打开不乱码。
- 字段的具体形状以 `src/mock/shop.js`、`admin.js`、`staff.js`、`work.js` 为准（它们就是能跑的接口说明）；订单按角色裁剪字段在 `src/mock/views.js`，每条后台接口允许哪些角色在各文件的 `*_ROUTE_ROLES` 里。

3. 陪玩服务由客服在线下收款。后端校验所有打手已接单且本轮派单未变化后，才接受「开始服务」。首次开始时更新销量和消费，重复请求不能重复计入。
4. 员工账号放到服务端数据库里；现在的演示账号写在 `src/constants/staff.js`，密码加盐后用 SHA-256 存（`src/mock/sha256.js`）。

## 还没做（按需再加）

- 真后端：用 Node 服务跑同一套后端逻辑（`src/mock` 不依赖浏览器，可以原样搬过去），数据存文件或数据库，图片存服务器。这样手机上的商城和电脑上的后台才是同一份数据。
- 商城登录 / 多用户：现在商城是一个写死的用户（ID 10001）。
- 预存余额、优惠券。
- 购物车：虚拟商品只做了「立即购买」。
- 搜索、商品收藏。
- 后台操作日志、补发 / 修改交付内容、Banner 定时上下线。
- 陪玩接单后续计划包括打手手机页面、其他员工账号管理和密码重置、订单类型设置、商品下单字段编辑器、打手结算提现、超时自动退回、新单提醒和买家评价。

## 开发备注

- `vite.config.js` 里把 Vant 和 Element Plus 每个组件的样式入口都列进了 `optimizeDeps.include`。不列的话，开发时第一次进某个页面，Vite 发现新依赖会整页刷新一次，缓存的首页 / 分类页状态就丢了。
- `useKeepScroll` 要忽略「元素已脱离文档」时的 scroll 事件：Chrome 在页面被切走后会补发一次 scrollTop=0 的 scroll 事件，不忽略的话滚动位置会被清零。
- 后台的 `src/admin/api/request.js` 要引用路由（401 跳登录页），所以路由表里的 `AdminLayout` 必须懒加载，否则形成循环引用，热更新时报 `Cannot access 'AdminLayout' before initialization`。
- 假数据模式下 localStorage 每个网站只有约 500 万字符：上传的图片先压缩到 750 宽以内再存；占位图只存参数（色相、文字、宽高），返回数据时再生成 SVG。设置页能看到用量。
- 图表用 ECharts 6：`grid` 用 `outerBoundsMode` / `outerBoundsContain` 代替已废弃的 `containLabel`。

## 许可证

[MIT](LICENSE)。项目依赖通过 npm 安装。商品和会员海报由店铺提供，初始价位按海报整理。商品初始销量为虚拟销量。
