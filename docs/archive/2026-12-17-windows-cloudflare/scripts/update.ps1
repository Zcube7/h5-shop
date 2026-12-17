# 把线上机更新到 release 分支的最新版本。可在本机运行，也可由 Mac 经 SSH 远程运行：
#   ssh h5-win "powershell -NoProfile -ExecutionPolicy Bypass -File <代码目录>\scripts\windows\update.ps1"
# 步骤：备份 → 快进拉取 → 依赖有变才 npm ci → 前端有变才构建并整体替换（不中断）→ 服务端有变才重启（中断几秒）。
param(
  [string] $DataDir = 'C:\h5shop\data',
  [string] $Branch = 'release'
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
Set-Location $repo
$env:SHOP_DATA_DIR = $DataDir

function Step([string] $text) { Write-Host ("== " + $text) }
function Check([string] $what) { if ($LASTEXITCODE -ne 0) { throw ($what + '失败，已停止更新') } }

if (git status --porcelain) { throw '代码目录有未提交的改动，已停止更新。线上目录只能通过本脚本更新。' }
Step '备份数据'
node --no-warnings server/maintenance.mjs backup; Check '备份'

Step ('拉取 ' + $Branch)
$before = (git rev-parse HEAD).Trim()
git fetch origin $Branch; Check 'git fetch'
git checkout -q $Branch; Check '切换分支'
git merge --ff-only ("origin/" + $Branch); Check '快进更新'
$after = (git rev-parse HEAD).Trim()
if ($before -eq $after) { Write-Host '已经是最新版本，无需更新'; exit 0 }
$changed = @(git diff --name-only $before $after)

if ($changed -contains 'package-lock.json') { Step '安装依赖'; npm ci; Check 'npm ci' }
if ($changed | Where-Object { $_ -match '^(src/|public/|index\.html$|admin\.html$|vite\.config\.js$|scripts/build-local\.mjs$|package-lock\.json$)' }) {
  Step '构建并替换前端页面（不中断）'
  npm run build:local; Check '前端构建'
}
if ($changed | Where-Object { $_ -match '^(server/|src/mock/|src/api/|src/constants/|src/utils/|package-lock\.json$)' }) {
  Step '重启服务（中断几秒）'
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -match 'server[\\/]serve\.mjs' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force }
  Write-Host '常驻脚本会在 5 秒内重新启动服务；数据库需要升级时会先自动备份'
}
Write-Host ('更新完成：' + $before.Substring(0, 7) + ' -> ' + $after.Substring(0, 7))
