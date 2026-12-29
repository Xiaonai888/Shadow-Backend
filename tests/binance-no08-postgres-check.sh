#!/usr/bin/env bash
# Disposable PostgreSQL cluster only; never points to Supabase or external DB.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
if [[ "$(id -u)" -eq 0 ]]; then echo 'Run as non-root; PostgreSQL initdb refuses root' >&2; exit 2; fi
if [[ $# != 0 ]]; then echo 'No external database arguments accepted' >&2; exit 2; fi
BINDIR="${PG_BINDIR:-$(pg_config --bindir 2>/dev/null || true)}"
for app in initdb pg_ctl psql; do
  if [[ -z "$BINDIR" || ! -x "$BINDIR/$app" ]]; then echo "Missing PostgreSQL: $app" >&2; exit 2; fi
done
MIGRATIONS=(
  sql/075_verified_order_release.sql
  sql/079_order_security_guards.sql
  sql/101_demo_protective_state.sql
  sql/114_protective_arm_state.sql
  sql/118_atomic_protective_recovery.sql
  sql/194_demo_terminal_partial_ledger_verifier_STAGING.sql
  sql/195_demo_partial_atomic_buy_STAGING.sql
)
for name in tests/binance-no08-postgres-fixture.sql tests/binance-no08-postgres-full-atomic.sql tests/binance-no08-postgres-partial-buy.sql tests/binance-no08-postgres-dispatch.sql sql/192_demo_dispatch_claim_STAGING.sql sql/193_demo_limit_dispatch_authorization_STAGING.sql "${MIGRATIONS[@]}"; do
  [[ -r "$ROOT/$name" ]] || { echo "Missing $name" >&2; exit 2; }
done
# Critical: clear ALL PostgreSQL environment input. A private Unix socket and
# fresh directory below are the only allowed connection path.
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS PGSSLMODE PGSSLROOTCERT PGSSLCERT PGSSLKEY
umask 077
BASE="$(mktemp -d /tmp/shadow-no08-pg.XXXXXXXX)"
DATA="$BASE/data"; SOCKET="$BASE/socket"; mkdir -m 700 "$SOCKET"
PORT=55442; STARTED=0
cleanup(){
  code=$?; trap - EXIT INT TERM
  if (( STARTED )) || [[ -f "$DATA/postmaster.pid" ]]; then
    "$BINDIR/pg_ctl" -D "$DATA" -m immediate -w stop >/dev/null 2>&1 || {
      echo "FAILED TO STOP private cluster: $BASE (not deleting)" >&2; exit 1;
    }
  fi
  if (( code != 0 )); then echo 'PostgreSQL fixture failed; final server log:' >&2; tail -n 20 "$BASE/server.log" >&2 || true; fi
  rm -rf -- "$BASE"; exit "$code"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"$BINDIR/initdb" -D "$DATA" -U shadow_no08_fixture_owner -A trust --no-locale --encoding=UTF8 --no-sync >/dev/null
"$BINDIR/pg_ctl" -D "$DATA" -l "$BASE/server.log" -o "-h '' -k '$SOCKET' -p $PORT -F" -w start >/dev/null
STARTED=1
PSQL=("$BINDIR/psql" -X --no-password -v ON_ERROR_STOP=1 -h "$SOCKET" -p "$PORT" -U shadow_no08_fixture_owner)
"${PSQL[@]}" -d postgres -c 'CREATE DATABASE shadow_binance_no08_fixture;'
FILES=(tests/binance-no08-postgres-fixture.sql "${MIGRATIONS[@]}" tests/binance-no08-postgres-full-atomic.sql tests/binance-no08-postgres-partial-buy.sql)
for file in "${FILES[@]}"; do
  echo "NO08 PostgreSQL: $file"
  "${PSQL[@]}" -d shadow_binance_no08_fixture -f "$ROOT/$file"
done
echo 'PASS No08 PostgreSQL: full-fill atomic, rollback, partial BUY, and SQL 192/193 durable dispatch authorization (private disposable cluster)'
