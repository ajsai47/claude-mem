#!/bin/bash
set -euo pipefail
base=$(cd "$(dirname "$0")" && pwd)
export MEM0_TELEMETRY=False HF_HUB_OFFLINE=1 HF_HUB_DISABLE_TELEMETRY=1
export HOME="$PWD"
if [ ! -s documents.vec.json ]; then python "$base/encode.py"; fi
bun "$base/compare.ts"
if [ ! -s mem0.json ]; then python "$base/mem0_direct.py"; fi
bash "$base/zep.sh"
python "$base/score.py"
