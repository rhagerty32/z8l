#!/bin/zsh
set -euo pipefail

BIN="/opt/homebrew/opt/postgresql@18/bin"
CELLAR="/opt/homebrew/Cellar/postgresql@18/18.6"
CELLAR_SHARE="$CELLAR/share/postgresql"
CELLAR_LIB="$CELLAR/lib/postgresql"
DATA="${Z8L_PGDATA:-$HOME/Library/Application Support/z8l/postgres}"

if [[ ! -x "$BIN/pg_ctl" ]]; then
  echo "PostgreSQL 18 is not installed. Run: brew install postgresql@18" >&2
  exit 1
fi

if [[ ! -e /opt/homebrew/share/postgresql@18/timezone ]]; then
  mkdir -p /opt/homebrew/share
  ln -sfn "$CELLAR_SHARE" /opt/homebrew/share/postgresql@18
fi
if [[ ! -f /opt/homebrew/lib/postgresql@18/dict_snowball.dylib ]]; then
  mkdir -p /opt/homebrew/lib
  ln -sfn "$CELLAR_LIB" /opt/homebrew/lib/postgresql@18
fi

mkdir -p "$(dirname "$DATA")"
if [[ ! -f "$DATA/PG_VERSION" ]]; then
  "$BIN/initdb" --locale=en_US.UTF-8 -E UTF-8 "$DATA"
fi

if ! "$BIN/pg_isready" -q; then
  "$BIN/pg_ctl" -D "$DATA" -l "$DATA/server.log" start
fi

for _ in {1..40}; do
  "$BIN/pg_isready" -q && break
  sleep 0.25
done

if ! "$BIN/pg_isready" -q; then
  echo "Postgres failed to start. See $DATA/server.log" >&2
  exit 1
fi

"$BIN/createdb" z8l 2>/dev/null || true
"$BIN/psql" -d z8l -c 'SELECT 1' >/dev/null
echo "Postgres ready (database z8l)."
