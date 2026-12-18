# 部署到云服务器（香港过渡，备案后迁内地）

线上服务用 `npm run serve:public` 运行，前面由 Caddy 负责 HTTPS，systemd 负责开机自启和崩溃重启。部署分两步：

1. 先在香港服务器上过渡。
2. ICP 备案通过后，迁到内地服务器，步骤完全一样，代码不用改。

## 香港过渡服务器

- **不用 ICP 备案**：服务器在中国香港，域名用一个过渡域名就行，不能用准备拿去备案的正式域名。
- **公安联网备案**：只给内部员工用、有访问口令的后台要不要办，暂时没查到明确说法。商城正式对外前再确认。
- **购买**：用个人实名账号按月购买轻量服务器，至少 2 核 2G（要在服务器上安装依赖、构建前端），系统选 Ubuntu 24.04，只用 SSH 密钥登录。
  - 首选腾讯云锐驰型，备选阿里云通用型。
  - 选不限流量的套餐，阿里云不要选“国际型”。
- **先测速再迁数据**：两家官方文档都写明，从内地访问香港服务器可能有较大延迟和丢包，不承诺跨境质量。
  - 服务器和域名配好后，先只放一个空的测试店（见下面的“只做测速”）。
  - 让员工在晚高峰用 4G 和家里宽带分别打开试试，没问题再迁正式数据。
- **个人账号注意**：
  - 开自动续费或定好提醒。到期会停机，之后数据会被释放。
  - 账号开二次验证。
  - 定期把备份下载回 Mac，不要只留在服务器上。
- **以后迁走**：备案下来后，按下面的“迁移数据”换到内地服务器，改 DNS，香港服务器到期不再续费。

### 只做测速

正式数据迁过去之前，可以先放一个全新的空店，只用来测打开速度：

1. 按“服务器准备”装好 Node、Caddy 和代码。
2. 在服务器上用 `npm run serve:local` 起一次空店。它只监听本机：在 Mac 上执行 `ssh -L 4197:127.0.0.1:4197 <服务器>` 做端口转发，然后在 Mac 浏览器打开 `http://127.0.0.1:4197/admin.html`（要用 127.0.0.1，不能用 localhost），建一个测试管理员。
3. 停掉它，执行 `npm run access:rotate`，再改用线上入口 `serve:public` 运行，让员工打开页面看速度。
4. 测完把这个测试数据目录删掉，再迁正式数据。

## 内地备案要点

- 用公司主体办理。个人备案只能用于个人非经营性网站。
- 服务器要在内地节点、包年包月，买满 3 个月（续费可以累计），在购买服务器的云厂商提交备案。
- 域名已实名，持有人和备案主体一致。
- 网站开通后 30 天内，到全国互联网安全管理服务平台办公安备案。
- 以后商城对外接单、接入微信或支付宝收款时，另外确认是否需要 ICP 经营许可证，以及支付类目要求。

## 服务器准备（Ubuntu 24.04）

香港服务器 2026-12-17 就是按下面这些命令初始化的，用默认用户 `ubuntu` 执行，这个用户有免密 sudo。

1. **SSH 只允许密钥登录**：云厂商镜像的 `50-cloud-init.conf` 默认开着密码登录。在它前面加一个配置文件把密码登录关掉，因为同一项设置以先读到的为准：

   ```bash
   printf "%s\n" "PasswordAuthentication no" "KbdInteractiveAuthentication no" "PermitRootLogin no" \
     | sudo tee /etc/ssh/sshd_config.d/10-h5shop.conf
   sudo sshd -t && sudo systemctl reload ssh
   ```

   改完从 Mac 重新连一次，确认密钥还能登录、密码方式会被拒绝。万一连不上，还可以从云厂商控制台的网页终端登录。
2. **防火墙**：

   ```bash
   sudo ufw allow 22/tcp && sudo ufw allow 80/tcp && sudo ufw allow 443/tcp && sudo ufw --force enable
   ```

   云厂商控制台里的防火墙也要放开这三个端口。
3. **Node.js 22**：从 nodejs.org 下载官方 `linux-x64` 包，用 `SHASUMS256.txt` 核对校验值后解压到 `/opt`，再把 `node`、`npm`、`npx` 链接到 `/usr/local/bin`。版本和开发机保持一致。
4. **Caddy**：按 Caddy 官方文档添加 cloudsmith 的 apt 源再安装。签名密钥指纹是 `6576 0C51 EDEA 2017 CEA2 CA15 155B 6D79 CA56 EA34`。
5. **专用用户和目录**：

   ```bash
   sudo useradd --create-home --shell /usr/sbin/nologin shop
   sudo install -d -o shop -g shop -m 755 /srv/h5shop
   sudo install -d -o shop -g shop -m 700 /var/lib/h5shop
   ```

   代码放在 `/srv/h5shop/app`，正式使用时跟 `release` 分支；数据放在 `/var/lib/h5shop`。
6. **拉代码并构建**：

   ```bash
   sudo -u shop -H git clone -b release https://github.com/Zcube7/h5-shop.git /srv/h5shop/app
   cd /srv/h5shop/app && sudo -u shop -H npm ci && sudo -u shop -H npm run build:local
   ```

   在 2 核 2G 的机器上，`npm ci` 约 11 秒，构建约 7 秒。
7. **systemd 服务** `/etc/systemd/system/h5shop.service`：

   ```ini
   [Unit]
   Description=h5shop
   After=network-online.target

   [Service]
   User=shop
   WorkingDirectory=/srv/h5shop/app
   Environment=SHOP_PUBLIC_ORIGIN=https://admin.example.cn
   Environment=SHOP_DATA_DIR=/var/lib/h5shop
   Environment=SHOP_PORT=4199
   # 不用访问口令、直接用员工账号登录时加上这一行（香港服务器 2026-12-17 起是这样）
   Environment=SHOP_ACCESS=off
   ExecStart=/usr/bin/node --no-warnings server/serve.mjs
   Restart=always
   RestartSec=5

   [Install]
   WantedBy=multi-user.target
   ```

8. **Caddyfile**：自动申请并续期 HTTPS 证书。访问口令的失败限速按访客 IP 计算，所以要把真实 IP 传过去。
   `/assets/` 下的脚本和样式交给 Caddy 压缩（体积约减到三分之一）；服务端已让这些带哈希的文件长期缓存。接口响应不压缩。

   ```
   admin.example.cn {
     @assets path /assets/*
     encode @assets zstd gzip
     reverse_proxy 127.0.0.1:4199 {
       header_up CF-Connecting-IP {remote_host}
     }
   }
   ```

## 迁移数据

数据来源：第一次是这台 Mac 的 4197 店，以后从香港迁内地时是香港服务器。

1. 停掉旧服务，然后执行 `npm run db:backup`。
   - Mac 4197：停掉服务后，把 `~/Zcube7/h5-shop/kook.token` 移出数据目录，再备份。
   - 香港服务器：执行 `systemctl stop h5shop`，再带上 `SHOP_DATA_DIR=/var/lib/h5shop` 备份。
2. 把备份文件夹传到服务器的 `/var/lib/h5shop/backups/`，再执行 `npm run db:restore -- <备份编号>` 和 `npm run db:verify`，执行时都要带上 `SHOP_DATA_DIR=/var/lib/h5shop`。
3. 把 KOOK 令牌放到 `/var/lib/h5shop/kook.token`，权限 600，只用 scp 传，不经过聊天、网页或 Git。同一个令牌只能在一处连接，旧机器上的令牌文件要移走。
4. 在服务器上执行 `npm run access:rotate` 生成新口令，然后 `systemctl enable --now h5shop`。
5. 把域名解析到服务器，用手机 4G 打开测试：输口令、登录、代客下单、看 KOOK 卡片。
6. 确认无误后，停用旧服务器。迁内地时，香港服务器和过渡域名到期不再续费。

## 更新

在 Mac 上 SSH 到服务器执行更新脚本 [scripts/linux/update.sh](../scripts/linux/update.sh)，登录用户要有 sudo 权限：

```bash
ssh <服务器> 'sudo /srv/h5shop/app/scripts/linux/update.sh'
```

1. **检查**：拉取 `release` 分支，没有新提交就直接结束；和线上代码分叉了就停下，不动线上。
2. **备份**：有新提交时先手动备份一次。
3. **更新代码**：快进到 `release` 的最新提交。
4. **依赖**：`package-lock.json` 有变化才执行 `npm ci`。
5. **前端**：页面有变化才执行 `npm run build:local`。先构建到临时目录再整体替换，页面不中断。
6. **重启**：服务端代码或它引用的 `src/mock`、`src/api`、`src/constants`、`src/utils` 有变化，才执行 `systemctl restart h5shop`，中断几秒。

注意：
- git、npm 和备份都以 `shop` 用户身份执行，只有重启服务用 root。
- 线上代码目录有本地改动时，脚本会拒绝更新，所以不要在服务器上直接改代码。
- 数据目录、分支、服务名可以用环境变量 `SHOP_DATA_DIR`、`BRANCH`、`SERVICE` 改。

### 更新后核验

先确认服务器 `release` 提交与预期相同，检查 systemd 服务保持运行且没有反复重启。再访问商城、后台及入口脚本，确认未登录访问顾客列表返回 401。更新脚本在构建前就已快进代码，若构建或重启失败，重跑时显示「已经是最新版本」不能证明站点已更新。应修复失败的步骤并重新核验。

数据库升级后，按 README 的「数据目录与备份」校验当前库、发布前的 `manual-` 和迁移前的 `upgrade-` 备份。核对数据库版本、外键、订单归属、累计消费、绑定及开关。v12 起还要对照自传头像，待看板首轮采集后检查已绑定账号覆盖数。见 [v12 头像同步](changes/2026-12-18-kook-profile-sync.md)和 [v11 顾客管理](changes/2026-12-18-customer-identity.md)。

### 回退

- 数据库版本兼容时，可在开发机用 `git revert` 撤销问题提交，推送到 `release` 后再执行更新脚本。
- **跨数据库版本回退时，代码和数据库要配套。** 先停止写入并保留现库、上传文件和升级后的新增数据，核对需要保留的变更。使用与备份匹配的旧版程序，在隔离目录恢复紧邻迁移前且已校验的 `upgrade-` 备份。例如从 v12 回退到 v11 时，使用 v11 的程序和恢复工具，避免自动升级。核验数据并处理升级后新增记录，再配套切换代码与数据，恢复服务。
