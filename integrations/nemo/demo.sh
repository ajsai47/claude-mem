#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")"
model="${1:?Pass the path to NVIDIA Nemotron 3 Nano 4B Q4_K_M}"
sha=be5d9a656a51922f24f1f09a759cebb694e1f5d9728bf0ef9f8c972c5a0b5ef2
python -c 'import hashlib,sys
with open(sys.argv[1], "rb") as f:
    if hashlib.file_digest(f, "sha256").hexdigest() != sys.argv[2]:
        sys.exit("Unexpected Nemotron SHA-256")' "$model" "$sha"
port=$(python -c 'import socket
with socket.socket() as s:
    s.bind(("127.0.0.1",0))
    print(s.getsockname()[1])')
url="http://127.0.0.1:$port"
llama-server -m "$model" --host 127.0.0.1 --port "$port" --alias nemotron \
  -c 2048 -np 1 -t 3 --jinja --no-webui --no-warmup &
pid=$!
trap 'kill "$pid" 2>/dev/null || true; wait "$pid" || true' EXIT
for i in {1..120}; do
  kill -0 "$pid"
  if curl -fs "$url/health" >/dev/null; then
    if [ "${2:-}" = decisions ]; then
      python decision_demo.py --url "$url" --out "${3:-decisions.json}"
      exit 0
    fi
    python benchmark.py --url "$url" --questions "${2:-3}" --out "${3:-demo.json}"
    exit 0
  fi
  sleep 1
done
exit 1
