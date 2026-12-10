#!/bin/bash
# Throwaway local Postgres 17: stub Supabase platform schemas, apply EVERY migration in order (gmail push,
# scheduled mail, APNs, typing, solo Spaces, Collaborative Spaces), then run the multi-user isolation suite.
# Nothing remote. PG_BIN defaults to the embedded Postgres used on Cole's box.
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/../../.." && pwd)"
B="${PG_BIN:-/workspace/z8l-collab-spaces-build-notes/pg/node_modules/@embedded-postgres/linux-x64/native/bin}"
D=$(mktemp -d); P=$((55500 + RANDOM % 400))
"$B/initdb" -D "$D/data" -A trust -U postgres >/dev/null
"$B/pg_ctl" -D "$D/data" -o "-p $P -k $D -c listen_addresses=''" -l "$D/log" start >/dev/null
trap '"$B/pg_ctl" -D "$D/data" stop -m immediate >/dev/null; rm -rf "$D"' EXIT
q() { psql -h "$D" -p "$P" -U postgres -X -q "$@"; }
q -c "create extension if not exists pgcrypto" >/dev/null
q -v ON_ERROR_STOP=1 -f "$HERE/stub.sql" >/dev/null
for f in "$ROOT"/supabase/migrations/*.sql; do
  # The platform extensions are stubbed above (stub.sql); the real project has them.
  sed -E '/create extension if not exists (pg_cron|pg_net|supabase_vault)/d' "$f" | q -v ON_ERROR_STOP=1 >/dev/null 2>"$D/err" || { echo "FAILED: $(basename "$f")"; cat "$D/err"; exit 1; }
  echo "applied $(basename "$f")"
done
q -v ON_ERROR_STOP=1 -t -A -o /dev/null -f "$HERE/isolation.sql" 2>&1 | sed -E 's/^psql:[^ ]*: (NOTICE:  )?//'
