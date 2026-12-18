#!/bin/bash
set -euo pipefail
root=$(cd "$(dirname "$0")" && pwd)
cd "$1"
export HOME="$PWD" MEM0_TELEMETRY=False HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1
: "${FASTEMBED_CACHE_PATH:?Set FASTEMBED_CACHE_PATH to the prepared model cache}"
bun "$root/export.ts" > cases.json
for arm in mem0_raw mem0; do
  for mode in write read; do
    python "$root/mem0_baseline.py" "$mode" "$arm" < cases.json
  done
done
env -i HOME="$PWD" PATH="$PATH" CLAUDE_MEM_DATA_DIR="$PWD" NEMOTRON_PORT="$NEMOTRON_PORT" EXTRA=1 bun "$root/evaluate.ts"
