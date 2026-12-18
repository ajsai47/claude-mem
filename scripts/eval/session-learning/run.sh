#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
root=$PWD
if [ "$#" -lt 1 ] || [ "$#" -gt 2 ]; then
  echo 'Usage: bash run.sh MODEL.gguf [COMPLETED_RUN_DIRECTORY]' >&2
  exit 2
fi
model=$(realpath "$1")
echo "be5d9a656a51922f24f1f09a759cebb694e1f5d9728bf0ef9f8c972c5a0b5ef2  $model" | shasum -a 256 -c - >&2
out=${2:-$(mktemp -d)}
out=$(cd "$out" && pwd -P)
if [ "$#" = 2 ]; then
  test -f "$out/memory.db" && test -s "$out/capture.jsonl" && test -s "$out/answers.jsonl" || exit 2
  if [ -e "$out/mem0_raw" ] || [ -e "$out/extra.jsonl" ]; then
    echo "Use a fresh copy of the completed first pass to avoid mixed results." >&2
    exit 2
  fi
fi
echo "$out"
port=$(python3 -c 'import socket;s=socket.socket();s.bind(("127.0.0.1",0));print(s.getsockname()[1])')
llama-server -m "$model" --host 127.0.0.1 --port "$port" --alias nemotron -c 16384 -np 1 -t 3 --jinja --no-webui --no-warmup --chat-template-kwargs '{"enable_thinking":false}' --temp 0 --seed 17 >>"$out/server.log" 2>&1 &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
ready=0
for i in {1..90}; do
  kill -0 "$pid"
  if curl -fs "http://127.0.0.1:$port/health" >/dev/null; then ready=1; break; fi
  sleep 1
done
test "$ready" = 1 || exit 1
if [ "$#" = 2 ]; then
  export NEMOTRON_PORT="$port"
  bash "$root/compare.sh" "$out"
  exit 0
fi
cd "$out"
env -i HOME="$out" PATH="$PATH" CLAUDE_MEM_DATA_DIR="$out" NEMOTRON_PORT="$port" bun "$root/capture.ts" | tee capture.jsonl
env -i HOME="$out" PATH="$PATH" CLAUDE_MEM_DATA_DIR="$out" NEMOTRON_PORT="$port" bun "$root/evaluate.ts"
