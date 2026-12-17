# 线上服务常驻脚本：由“任务计划程序”开机运行（不管用户是否登录）。
# 服务进程退出或被更新脚本结束后，5 秒内自动重新启动。日志写在数据目录的 serve.log。
param(
  [Parameter(Mandatory = $true)] [string] $PublicOrigin,
  [string] $DataDir = 'C:\h5shop\data',
  [int] $Port = 4199
)
$ErrorActionPreference = 'Stop'
$repo = Split-Path (Split-Path $PSScriptRoot -Parent) -Parent
Set-Location $repo
New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$env:SHOP_PUBLIC_ORIGIN = $PublicOrigin
$env:SHOP_DATA_DIR = $DataDir
$env:SHOP_PORT = "$Port"
$log = Join-Path $DataDir 'serve.log'
while ($true) {
  Add-Content -Path $log -Value ("==== {0} 启动服务" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss')) -Encoding UTF8
  & node --no-warnings server/serve.mjs *>> $log
  Add-Content -Path $log -Value ("==== {0} 服务已退出（代码 {1}），5 秒后重启" -f (Get-Date -Format 'yyyy-MM-dd HH:mm:ss'), $LASTEXITCODE) -Encoding UTF8
  Start-Sleep -Seconds 5
}
