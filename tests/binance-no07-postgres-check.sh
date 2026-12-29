#!/usr/bin/env bash
# NO07: ephemeral PostgreSQL cluster only. No network, Supabase or Render credentials.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
[[ $# == 0 ]] || { echo 'External database arguments are forbidden' >&2; exit 2; }
[[ "$(id -u)" -ne 0 ]] || { echo 'Run as a non-root user' >&2; exit 2; }
BINDIR="${PG_BINDIR:-$(pg_config --bindir 2>/dev/null || true)}"
for tool in initdb pg_ctl psql; do
  [[ -x "$BINDIR/$tool" ]] || { echo "Postgres binary unavailable: $tool" >&2; exit 2; }
done
FILES=(
 tests/binance-no07-postgres-fixture.sql
 sql/075_verified_order_release.sql
 sql/079_order_security_guards.sql
 sql/101_demo_protective_state.sql
 sql/113_protective_exit_recovery.sql
 sql/114_protective_arm_state.sql
 sql/118_atomic_protective_recovery.sql
 sql/194_demo_terminal_partial_ledger_verifier_STAGING.sql
 sql/195_demo_partial_atomic_buy_STAGING.sql
 sql/196_demo_partial_atomic_sell_STAGING.sql
 sql/198_demo_partial_sell_history_STAGING.sql
 sql/199_demo_partial_sell_integration_STAGING.sql
 tests/binance-no07-postgres-full-sell.sql
 tests/binance-no07-postgres-partial-sell.sql
)
for file in "${FILES[@]}"; do [[ -r "$ROOT/$file" ]] || { echo "Missing $file" >&2; exit 2; }; done
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS PGSSLMODE PGSSLROOTCERT PGSSLCERT PGSSLKEY
umask 077
BASE="$(mktemp -d /tmp/shadow-no07-pg.XXXXXXXX)"
DATA="$BASE/data"; SOCKET="$BASE/socket"; mkdir -m 700 "$SOCKET"
PORT=55443; STARTED=0
cleanup(){
  code=$?; trap - EXIT INT TERM
  if (( STARTED )) || [[ -f "$DATA/postmaster.pid" ]]; then
    "$BINDIR/pg_ctl" -D "$DATA" -m immediate -w stop >/dev/null 2>&1 || {
      echo "STOP FAILURE: private cluster preserved at $BASE" >&2; exit 1;
    }
  fi
  if (( code != 0 )); then echo 'NO07 PostgreSQL failure (server tail):' >&2; tail -n 16 "$BASE/server.log" >&2 || :; fi
  rm -rf -- "$BASE"; exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$BINDIR/initdb" -D "$DATA" -U shadow_no07_fixture_owner -A trust --no-locale --encoding=UTF8 --no-sync >/dev/null
"$BINDIR/pg_ctl" -D "$DATA" -l "$BASE/server.log" -o "-h '' -k '$SOCKET' -p $PORT -F" -w start >/dev/null
STARTED=1
PSQL=("$BINDIR/psql" -X --no-password -v ON_ERROR_STOP=1 -h "$SOCKET" -p "$PORT" -U shadow_no07_fixture_owner)
"${PSQL[@]}" -d postgres -c 'CREATE DATABASE shadow_binance_no07_fixture;'
for file in "${FILES[@]}"; do
  echo "NO07 PostgreSQL: $file"
  "${PSQL[@]}" -d shadow_binance_no07_fixture -f "$ROOT/$file"
done
echo 'PASS No07 PostgreSQL: full SELL, partial SELL, rollback, history and closed permissions'
