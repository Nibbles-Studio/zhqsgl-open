#!/bin/bash
# 双击从仓库根目录启动本地寝室小程序。不连接微信云，不安装依赖。
set -euo pipefail

ROOT="$(cd "$(dirname "$0")" && pwd)"
cd "$ROOT"

fail() {
  printf '%s\n' "$1" >&2
  if [ -t 0 ]; then
    printf '按回车关闭。\n' >&2
    read -r _ || true
  fi
  exit 1
}

pick_node() {
  local candidate
  if ! command -v node >/dev/null 2>&1; then
    return 1
  fi
  candidate="$(command -v node)"
  if [ -x "$candidate" ] && "$candidate" -e 'process.exit(Number(process.versions.node.split(".")[0]) >= 18 ? 0 : 1)'; then
    printf '%s\n' "$candidate"
    return 0
  fi
  return 1
}

if [ ! -f "$ROOT/local/start.js" ]; then
  fail "找不到 local/start.js。请从仓库根目录保留这份启动脚本。"
fi

NODE="$(pick_node)" || fail "未找到 Node.js 18 或更高版本。请把 node 放到 PATH 中。启动不会安装依赖。"

status=0
"$NODE" "$ROOT/local/start.js" "$@" || status=$?
if [ "$status" -ne 0 ]; then
  fail "本地服务没有保持运行（退出码 ${status}）。"
fi
