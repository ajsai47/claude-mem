#!/bin/bash
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
llama-server -m "$1" --host 127.0.0.1 --port "$port" --alias nemotron -c 2048 -np 1 -t 3 --jinja --no-webui --no-warmup >inference.log 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..90}; do
  kill -0 "$pid"
  if curl -fs "http://127.0.0.1:$port/health" >/dev/null; then
    python "$root/answer.py" "$port"
    python "$root/grade.py"
    exit 0
  fi
  sleep 1
done
exit 1
