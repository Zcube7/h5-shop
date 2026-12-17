#!/usr/bin/env bash
# 把线上服务器更新到 release 分支的最新版本。在 Mac 上执行：
#   ssh <服务器> 'sudo /srv/h5shop/app/scripts/linux/update.sh'
# 步骤：备份 → 快进拉取 → 依赖有变才 npm ci → 前端有变才构建并整体替换（不中断）→ 服务端有变才重启（中断几秒）。
# 代码和数据都属于运行服务的用户（默认 shop），git、npm、备份都以这个用户身份执行；只有重启服务需要 root。
#
# 可用环境变量覆盖：SHOP_DATA_DIR（默认 /var/lib/h5shop）、BRANCH（默认 release）、
# APP_USER（默认 shop）、SERVICE（默认 h5shop）。H5SHOP_RESTART 只给本机测试用，替代 systemctl 重启。
set -euo pipefail

DATA_DIR="${SHOP_DATA_DIR:-/var/lib/h5shop}"
BRANCH="${BRANCH:-release}"
APP_USER="${APP_USER:-shop}"
SERVICE="${SERVICE:-h5shop}"
repo="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
cd "$repo"

step() { printf '== %s\n' "$1"; }
fail() { printf '更新失败：%s\n' "$1" >&2; exit 1; }
# 以服务用户身份执行，避免把 root 所有的文件留在代码或数据目录里。
as_app() {
  if [ "$(id -un)" = "$APP_USER" ]; then SHOP_DATA_DIR="$DATA_DIR" "$@"
  else sudo -u "$APP_USER" -H env SHOP_DATA_DIR="$DATA_DIR" PATH="$PATH" "$@"
  fi
}
restart() {
  if [ -n "${H5SHOP_RESTART:-}" ]; then eval "$H5SHOP_RESTART"
  elif [ "$(id -u)" -eq 0 ]; then systemctl restart "$SERVICE"
  else sudo systemctl restart "$SERVICE"
  fi
}

[ -z "$(as_app git status --porcelain)" ] || fail '代码目录有未提交的改动。线上目录只能通过本脚本更新。'

step "检查 $BRANCH"
as_app git fetch -q origin "$BRANCH" || fail 'git fetch'
as_app git checkout -q "$BRANCH" || fail '切换分支'
before="$(as_app git rev-parse HEAD)"
target="$(as_app git rev-parse "origin/$BRANCH")"
if [ "$before" = "$target" ]; then
  echo '已经是最新版本，无需更新'
  exit 0
fi
as_app git merge-base --is-ancestor "$before" "$target" || fail '只能快进更新，release 分支和线上代码分叉了，请检查'

step '备份数据'
as_app node --no-warnings server/maintenance.mjs backup || fail '备份没有成功，代码未改动'

step "拉取 $BRANCH"
as_app git merge -q --ff-only "origin/$BRANCH" || fail '快进更新'
after="$(as_app git rev-parse HEAD)"
changed="$(as_app git diff --name-only "$before" "$after")"

if grep -qx 'package-lock.json' <<<"$changed"; then
  step '安装依赖'
  as_app npm ci || fail 'npm ci'
fi
# 服务端每次请求都从磁盘读页面，前端整体替换后立即生效，不用重启。
if grep -Eq '^(src/|public/|index\.html$|admin\.html$|vite\.config\.js$|scripts/build-local\.mjs$|package-lock\.json$)' <<<"$changed"; then
  step '构建并替换前端页面（不中断）'
  as_app npm run build:local || fail '前端构建，线上页面未改动'
fi
# 服务端代码也会引用 src 下的业务规则和常量，这些改了同样要重启。
if grep -Eq '^(server/|src/mock/|src/api/|src/constants/|src/utils/|package-lock\.json$)' <<<"$changed"; then
  step '重启服务（中断几秒）'
  restart || fail '重启服务'
  echo '数据库需要升级时，服务启动前会先自动备份'
fi
echo "更新完成：${before:0:7} -> ${after:0:7}"
