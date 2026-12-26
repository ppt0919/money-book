#!/bin/bash
set -eu
cd "$(dirname "$0")"
export PATH="/opt/homebrew/bin:/usr/local/bin:$PATH:/Applications/ChatGPT.app/Contents/Resources"
url=http://127.0.0.1:8890/
running() { curl -fs --max-time 2 "$url" | grep -q '<title>小鳄有余</title>'; }
if running; then open "$url"; exit 0; fi
if ! command -v node >/dev/null; then echo "请安装 Node.js 22 或更新版本后重试"; exit 1; fi
node 04-scripts/dev.mjs --preview &
pid=$!
trap 'kill "$pid" 2>/dev/null || true' EXIT
for ((i=0; i<100; i++)); do
  kill -0 "$pid" || exit 1
  if running; then
    echo "已启动小鳄有余。关闭这个终端会结束本地服务。"
    open "$url"
    wait "$pid"
    exit
  fi
  sleep 0.2
done
echo "本地服务没有响应，请检查 8890 端口。"
exit 1
