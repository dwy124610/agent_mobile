#!/bin/sh
# Test an actual npm install in an isolated prefix without modifying global packages.
set -eu
source_package=${1:?Pass a .tgz file or an HTTPS release URL}
case "$source_package" in
  https://*|http://*|/*) ;;
  *) source_package="$PWD/$source_package" ;;
esac
scratch=$(mktemp -d)
pid=
cleanup() {
  if [ -n "$pid" ]; then
    kill -TERM "$pid" 2>/dev/null || true
    wait "$pid" 2>/dev/null || true
  fi
  rm -rf "$scratch"
}
trap cleanup EXIT
trap 'exit 1' INT TERM
cd "$scratch"
case "$source_package" in
  https://*|http://*) set -- --allow-remote=root ;;
  *) set -- ;;
esac
npm install "$@" --global --prefix "$scratch/prefix" --include=optional --ignore-scripts --no-audit --no-fund --prefer-offline "$source_package"
export AM_STATE_DIR="$scratch/state"
AM_DASHBOARD_PORT=$(node -e 'const s = require("net").createServer(); s.listen(0, "127.0.0.1", () => { console.log(s.address().port); s.close() })')
export AM_DASHBOARD_PORT
cli="$scratch/prefix/bin/am"
"$cli" start --no-open > daemon.log 2>&1 &
pid=$!
for i in $(seq 1 60); do
  if "$cli" status 2>/dev/null | grep -q '"relayConnected": true'; then
    "$cli" open --print | grep -q "^http://127.0.0.1:$AM_DASHBOARD_PORT/#"
    "$cli" pair | grep -q 'agent-mobile://pair?'
    "$cli" relay --help | grep -q 'am relay'
    html=$(curl --silent --fail "http://127.0.0.1:$AM_DASHBOARD_PORT/")
    printf '%s' "$html" | grep -q '扫码绑定这台电脑'
    printf '%s' "$html" | grep -q '连接方式'
    printf '%s' "$html" | grep -q '脚本工作台'
    echo 'PASS: npm install, am start, status, open, pair, relay help and dashboard HTML'
    exit 0
  fi
  sleep 0.25
done
echo 'Host did not authenticate with relay' >&2
cat daemon.log >&2
exit 1
