# 归档：Windows 机器加 Cloudflare 命名隧道的过渡方案

- **归档日期**：2026-12-17
- **为什么归档**：过渡期改用香港轻量云服务器（Caddy + systemd），部署和更新见 [docs/deploy-server.md](../../deploy-server.md)。这套 Windows 方案暂时用不上，但保留备用。
- **什么时候重新启用**：香港服务器测速不合格时。比如员工晚高峰用 4G 或家里宽带打开后台明显卡顿、经常打不开。

## 归档了什么

| 文件 | 原位置 | 用途 |
| --- | --- | --- |
| [deploy-windows.md](deploy-windows.md) | `docs/deploy-windows.md` | 部署步骤：Cloudflare 命名隧道、开机任务、Windows OpenSSH 只开放给本机、经 Cloudflare Access 从 Mac 远程更新 |
| [scripts/serve.ps1](scripts/serve.ps1) | `scripts/windows/serve.ps1` | 常驻脚本：由任务计划程序开机运行，服务退出后 5 秒自动重启 |
| [scripts/update.ps1](scripts/update.ps1) | `scripts/windows/update.ps1` | 一键更新：先备份，再快进拉取，依赖变了才 `npm ci`，页面变了才构建并整体替换，服务端变了才重启 |

两个脚本都按“放在 `scripts/windows/` 下”来算代码根目录，文件编码是带 BOM 的 UTF-8，换行是 CRLF，方便 Windows 自带的 PowerShell 读取中文。

## 重新启用

1. 把脚本移回原位置，否则脚本算出的代码根目录不对：

   ```bash
   git mv docs/archive/2026-12-17-windows-cloudflare/scripts scripts/windows
   git mv docs/archive/2026-12-17-windows-cloudflare/deploy-windows.md docs/deploy-windows.md
   ```

2. 把文档里指向 `../../deploy-server.md` 的链接改回 `deploy-server.md`，删掉开头的归档说明，并在 README 和 `docs/progress.md` 里改回链接。
3. 核对一遍归档以后线上入口（`server/serve.mjs`）和更新流程有没有变化。Linux 版的 [scripts/linux/update.sh](../../../scripts/linux/update.sh) 改过的地方，比如“没有新提交就不备份”“分叉时先检查再停下”，也要同步到 `update.ps1`。
4. 按 `deploy-windows.md` 部署。这套方案需要一个过渡域名和 Cloudflare 账号。
