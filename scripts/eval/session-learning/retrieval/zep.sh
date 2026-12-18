#!/bin/bash
# Use a private Unix socket and temporary database, never an installed cluster.
set -euo pipefail
export PGHOST=$(mktemp -d /tmp/cmem-pg.XXXXXXXX)
trap 'pg_ctl -D "$PGHOST/db" -m fast stop >/dev/null 2>&1 || true' EXIT
initdb -D "$PGHOST/db" --no-locale -E UTF8 -U bench --auth-local=trust --auth-host=reject >/dev/null
pg_ctl -D "$PGHOST/db" -l "$PGHOST/server.log" -o "-k $PGHOST -p 5432 -h ''" start
./zep-search
