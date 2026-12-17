# 部署到内地云服务器（备案后）

ICP 备案通过后，把线上服务从 Windows 过渡机迁到内地云服务器。代码不用改，和 Windows 用的是同一个线上入口 `npm run serve:public`，只是前面的 HTTPS 转发从 Cloudflare 隧道换成 Caddy。

## 备案要点

- 用公司主体办理。个人备案只能用于个人非经营性网站。
- 服务器要在内地节点、包年包月，买满 3 个月（续费可以累计），在购买服务器的云厂商提交备案。
- 域名已实名，持有人和备案主体一致。
- 网站开通后 30 天内，到全国互联网安全管理服务平台办公安备案。
- 以后商城对外接单、接入微信或支付宝收款时，另外确认是否需要 ICP 经营许可证，以及支付类目要求。

## 服务器准备（Ubuntu 24.04）

1. **登录和防火墙**：只允许 SSH 密钥登录，防火墙只开放 22、80、443。
2. **安装 Node.js 22、Git 和 Caddy**，并新建专用用户 `shop`：
   - 代码放在 `/srv/h5shop/app`，跟 `release` 分支。
   - 数据放在 `/var/lib/h5shop`，权限 700，属主是 `shop`。
3. **构建前端**：用 `shop` 用户执行 `npm ci` 和 `npm run build:local`。
4. **systemd 服务** `/etc/systemd/system/h5shop.service`：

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
   ExecStart=/usr/bin/node --no-warnings server/serve.mjs
   Restart=always
   RestartSec=5

   [Install]
   WantedBy=multi-user.target
   ```

5. **Caddyfile**：自动申请并续期 HTTPS 证书。访问口令的失败限速按访客 IP 计算，所以要把真实 IP 传过去：

   ```
   admin.example.cn {
     reverse_proxy 127.0.0.1:4199 {
       header_up CF-Connecting-IP {remote_host}
     }
   }
   ```

## 从 Windows 迁移

1. 在 Windows 上停掉 `h5shop` 任务，然后执行 `npm run db:backup`。
2. 把备份文件夹传到服务器的 `/var/lib/h5shop/backups/`，再执行 `npm run db:restore -- <备份编号>` 和 `npm run db:verify`，执行时都要带上 `SHOP_DATA_DIR=/var/lib/h5shop`。
3. 把 KOOK 令牌放到 `/var/lib/h5shop/kook.token`，权限 600。Windows 上的令牌文件要移走。
4. 在服务器上执行 `npm run access:rotate` 生成新口令，然后 `systemctl enable --now h5shop`。
5. 把域名解析到服务器，用手机 4G 打开测试：输口令、登录、代客下单、看 KOOK 卡片。
6. 确认无误后，停用 Windows 上的 cloudflared 服务和过渡域名。

## 更新

步骤和 Windows 一样：
1. 备份。
2. `git pull --ff-only`（`release` 分支）。
3. 依赖有变化时执行 `npm ci`。
4. 执行 `npm run build:local`，前端整体替换，不中断。
5. 服务端有变化时执行 `systemctl restart h5shop`。
