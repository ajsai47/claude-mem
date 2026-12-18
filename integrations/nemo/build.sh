#!/bin/sh
set -eu
cd "$(dirname "$0")"
bun build bridge.ts --target=bun --define __dirname=undefined --outfile=claude_mem_nat/bridge.js
cp ../../LICENSE ../../NOTICE .
