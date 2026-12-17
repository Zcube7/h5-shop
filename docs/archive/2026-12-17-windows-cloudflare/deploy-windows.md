# 在 Windows 机器上过渡部署（已归档）

> **已归档（2026-12-17）**：过渡期改用香港云服务器，见 [deploy-server.md](../../deploy-server.md)。这份文档和 `scripts/` 里的两个脚本只作备用，重新启用前先看同目录的 [README](README.md)，把脚本移回原位置。


内地备案办下来之前，用一台常开的 Windows 机器作为线上服务器，约 10 名员工全天使用后台。

- 外网访问走 Cloudflare 命名隧道，地址固定，不用在路由器上开端口。
- 员工先输**访问口令**，再用自己的员工账号登录。
- 商城前台关闭，订单由客服在后台“代客下单”录入。

备案后迁到内地服务器，见 [deploy-server.md](../../deploy-server.md)。

下文的 `admin.example.com`、`ssh.example.com` 换成你的过渡域名。代码目录为 `C:\h5shop\app`，数据目录为 `C:\h5shop\data`，端口 4199。

## 0. 先准备（由你来做）

1. 买一个过渡用的域名。不要用以后准备备案的那个：有的省份要求备案审核期间，被备案的域名不能访问。
2. 注册 Cloudflare 账号，添加这个域名，按提示把域名的 DNS 服务器改成 Cloudflare 给的两个。
3. Windows 上装好 Git 和 Node.js 22，并确认能访问 GitHub。

## 1. 代码和前端

在 PowerShell 里执行：

```powershell
New-Item -ItemType Directory -Force C:\h5shop | Out-Null
git clone -b release https://github.com/Zcube7/h5-shop.git C:\h5shop\app
cd C:\h5shop\app
npm ci
npm run build:local
```

线上目录只跟 `release` 分支，不要在这里改代码。以后的更新都用第 7 节的脚本。

## 2. 迁移数据

1. 在 Mac 上停掉 4197 服务，然后把 KOOK 令牌移出数据目录。同一个令牌只能在一处连接，否则按钮事件会被抢走。

   ```bash
   mv ~/Zcube7/h5-shop/kook.token ~/Zcube7/kook.token.moved
   ```

2. 在 Mac 上备份，记下输出的备份编号，例如 `manual-2026-12-20-101500-xxxxxxxx`：

   ```bash
   cd ~/Zcube/h5-shop && npm run db:backup
   ```

3. 把 Mac 上 `~/Zcube7/h5-shop/backups/<备份编号>` 整个文件夹拷到 Windows 的 `C:\h5shop\data\backups\` 下，用 U 盘或 scp 都可以。
4. 在 Windows 上恢复并校验：

   ```powershell
   cd C:\h5shop\app
   $env:SHOP_DATA_DIR = 'C:\h5shop\data'
   npm run db:restore -- <备份编号>
   npm run db:verify
   ```

   恢复后所有人的登录会失效，需要重新登录，密码不变。

5. 把 KOOK 令牌文件放到 `C:\h5shop\data\kook.token`。只能拷文件，不要经过聊天、网页或 Git。

## 3. 生成访问口令

```powershell
cd C:\h5shop\app
$env:SHOP_DATA_DIR = 'C:\h5shop\data'
npm run access:rotate
```

口令只显示这一次，请转交给需要用后台的员工。

- 每台设备通过后 7 天内免输，服务重启不影响。
- 怀疑口令泄露时重新执行一次，再重启服务。旧口令和所有设备的通行凭证会一起失效。

## 4. 开机自动运行服务

用管理员身份打开 PowerShell，注册一个开机任务。不管用户是否登录都会运行，服务退出后会自动拉起：

```powershell
$action = New-ScheduledTaskAction -Execute 'powershell.exe' -Argument '-NoProfile -ExecutionPolicy Bypass -File C:\h5shop\app\scripts\windows\serve.ps1 -PublicOrigin https://admin.example.com -DataDir C:\h5shop\data'
$trigger = New-ScheduledTaskTrigger -AtStartup
$principal = New-ScheduledTaskPrincipal -UserId $env:USERNAME -LogonType S4U -RunLevel Highest
$settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries
Register-ScheduledTask -TaskName 'h5shop' -Action $action -Trigger $trigger -Principal $principal -Settings $settings
Start-ScheduledTask -TaskName 'h5shop'
```

- 日志在 `C:\h5shop\data\serve.log`。
- 启动成功后，日志里会有“线上服务已启动 https://admin.example.com/admin.html”。

## 5. Cloudflare 命名隧道

在 Cloudflare 的 Zero Trust 控制台里操作（界面可能调整，大致位置如下）：

1. 网络 → 隧道 → 新建隧道 → 选 Cloudflared，命名为 `h5shop`。
2. 复制页面给出的 Windows 安装命令，在管理员 PowerShell 里执行：`cloudflared.exe service install <令牌>`。这样会装成 Windows 服务，开机自启、断线自动重连。
3. 添加公网主机名：
   - `admin.example.com`：类型 HTTP，地址 `127.0.0.1:4199`。
   - `ssh.example.com`：类型 SSH，地址 `127.0.0.1:22`。第 7 节远程更新时要用。
4. 访问控制 → 应用 → 新建自托管应用，域名填 `ssh.example.com`。策略只允许你的邮箱，SSH 入口就只有你能用。

`admin.example.com` 不需要再加 Cloudflare 的访问控制，访问口令和员工登录已经是两道门。

## 6. 让这台机器不间断运行

- 设置 → 系统 → 电源：接通电源时“从不”睡眠。笔记本不要合盖。
- 设置 → Windows 更新 → 高级选项 → 活动时间：设成手动，覆盖营业时段，避免白天自动重启。
- 尽量用有线网络。
- 重启电脑后，确认 `h5shop` 任务和 cloudflared 服务都自动起来了：用手机 4G 打开 `https://admin.example.com/admin.html` 试一下。

停掉旧的邀请内测时，先在内测的本机控制页关闭外网访问，再停掉内测进程。内测数据留在原目录，不迁移。

## 7. 从 Mac 远程更新

### 一次性准备

1. Windows 上开启自带的 OpenSSH 服务端，并且只允许本机连接和密钥登录：

   ```powershell
   Add-WindowsCapability -Online -Name OpenSSH.Server~~~~0.0.1.0
   Start-Service sshd
   Set-Service sshd -StartupType Automatic
   ```

   编辑 `C:\ProgramData\ssh\sshd_config`，设置 `ListenAddress 127.0.0.1` 和 `PasswordAuthentication no`。
   把 Mac 的公钥（`~/.ssh/id_ed25519.pub`）写进 `C:\ProgramData\ssh\administrators_authorized_keys`，然后执行下面三行：

   ```powershell
   icacls.exe C:\ProgramData\ssh\administrators_authorized_keys /inheritance:r /grant "Administrators:F" /grant "SYSTEM:F"
   Restart-Service sshd
   Disable-NetFirewallRule -Name OpenSSH-Server-In-TCP
   ```

   这里假设你的 Windows 账号是管理员；普通账号的公钥要放在 `C:\Users\<你>\.ssh\authorized_keys`。

2. Mac 上装好 cloudflared，在 `~/.ssh/config` 里加：

   ```
   Host h5-win
     HostName ssh.example.com
     User <Windows 用户名>
     ProxyCommand cloudflared access ssh --hostname %h
   ```

   第一次连接会打开浏览器，用你的邮箱收验证码登录 Cloudflare。

### 每次更新

1. 在 Mac 上测试通过后，把要发布的提交推到 `release` 分支（每次都先确认）。
2. 运行：

   ```bash
   ssh h5-win "powershell -NoProfile -ExecutionPolicy Bypass -File C:\h5shop\app\scripts\windows\update.ps1"
   ```

脚本会依次：
1. 备份数据。
2. 快进拉取 `release` 分支。
3. 依赖有变化时执行 `npm ci`。
4. 前端有变化时，先构建到临时目录再整体替换，页面不中断。
5. 服务端有变化时才重启，中断几秒，期间 KOOK 按钮的点击需要重点一次。

商品、价格、员工、店铺设置、KOOK 频道这些业务数据，直接在 Mac 浏览器里打开线上后台修改，马上生效，不用更新代码。

### 回滚

- **代码**：在 Windows 上 `git checkout <上一个提交>`，再 `npm run build:local`，然后结束 `serve.mjs` 进程，常驻脚本会自动重启它。之后把 `release` 分支也修正回来。
- **数据**：每次更新前都有 `manual-` 备份。每天还有 `auto-` 备份，保留 30 天。按 README 的“数据目录与备份”一节恢复。

## 8. 异地备份

数据只在这一台 Windows 上是不够的。建议每天在 Mac 上把最新的自动备份拉回来一份：

```bash
scp -r "h5-win:C:/h5shop/data/backups/auto-$(date +%F)" ~/h5shop-offsite/
```
