#!/usr/bin/env bash
# Disposable PostgreSQL fixture runner. Never connects to a supplied database.
# Requires PostgreSQL server/client binaries (initdb, pg_ctl, psql), non-root Linux/macOS.
# Optional --loopback uses a randomly authenticated loopback-only cluster if Unix sockets are unavailable.
set -euo pipefail
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
TEST="$ROOT/tests"
MODE=socket
if [[ "${1:-}" == "--loopback" ]]; then MODE=loopback; shift; fi
[[ "$#" == 0 ]] || { echo "Usage: bash tests/binance-protection-postgres-check.sh [--loopback]" >&2; exit 2; }
if [[ "$(id -u)" -eq 0 ]]; then
  echo "Run this temporary-cluster test as a non-root user." >&2; exit 2
fi
if [[ -n "${PG_BINDIR:-}" ]]; then
  BINDIR="$PG_BINDIR"
elif command -v pg_config >/dev/null 2>&1; then
  BINDIR="$(pg_config --bindir)"
else
  BINDIR="$(dirname -- "$(command -v initdb || true)")"
fi
for tool in initdb pg_ctl psql; do
  if [[ ! -x "$BINDIR/$tool" ]]; then
    echo "Missing local PostgreSQL $tool; set PG_BINDIR to the PostgreSQL server/client bin directory." >&2; exit 2
  fi
done
for f in "$TEST/binance-protection-postgres-fixture.sql" \
 "$ROOT/sql/124_demo_protection_snapshot.sql" "$ROOT/sql/127_demo_trailing_preview.sql" \
 "$TEST/binance-protection-postgres-snapshot.sql" "$TEST/binance-protection-postgres-trailing.sql" \
 "$TEST/binance-protection-postgres-permissions.sql"; do
  [[ -r "$f" ]] || { echo "Missing test source: $f" >&2; exit 2; }
done
# Ignore external connection/credential configuration; all endpoints below are explicit.
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE PGSERVICE PGSERVICEFILE PGOPTIONS PGSSLMODE PGSSLROOTCERT PGSSLCERT PGSSLKEY
umask 077
BASE="$(mktemp -d /tmp/shadow-protection-pg.XXXXXX)"
DATA="$BASE/data"
SOCKET="$BASE/socket"
mkdir "$SOCKET"
PORT=55432
STARTED=0
cleanup() {
  status=$?
  trap - EXIT INT TERM
  if [[ "$STARTED" == 1 ]] || { [[ -f "$DATA/postmaster.pid" ]] && "$BINDIR/pg_ctl" -D "$DATA" status >/dev/null 2>&1; }; then
    "$BINDIR/pg_ctl" -D "$DATA" -m fast -w stop >/dev/null 2>&1 || {
      echo "Temporary cluster could not stop; data retained at $BASE" >&2; exit 1;
    }
  fi
  if [[ "$status" != 0 && -f "$BASE/server.log" ]]; then
    echo "Temporary PostgreSQL test failed (last server messages):" >&2
    tail -n 12 "$BASE/server.log" >&2 || true
  fi
  rm -rf -- "$BASE"
  exit "$status"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
if [[ "$MODE" == loopback ]]; then
  command -v node >/dev/null || { echo "Node is required for isolated loopback mode." >&2; exit 2; }
  PORT="$(node -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{console.log(s.address().port);s.close();})')"
  node -e 'process.stdout.write(require("node:crypto").randomBytes(32).toString("hex")+"\n")' > "$BASE/password"
  # Test-only ephemeral password, private file. No connection to any external address.
  printf '127.0.0.1:%s:*:shadow_protection_fixture_owner:%s\n' "$PORT" "$(cat "$BASE/password")" > "$BASE/pgpass"
  export PGPASSFILE="$BASE/pgpass"
  "$BINDIR/initdb" -D "$DATA" -U shadow_protection_fixture_owner -A scram-sha-256 --pwfile="$BASE/password" --no-locale --encoding=UTF8 --no-sync >/dev/null
  rm -f -- "$BASE/password"
  "$BINDIR/pg_ctl" -D "$DATA" -l "$BASE/server.log" -o "-h 127.0.0.1 -k '' -p $PORT -F" -w start >/dev/null
  HOST=127.0.0.1
else
  "$BINDIR/initdb" -D "$DATA" -U shadow_protection_fixture_owner -A trust --no-locale --encoding=UTF8 --no-sync >/dev/null
  # Private 0700 Unix socket, no TCP listener. Fixed port only names this unique socket.
  "$BINDIR/pg_ctl" -D "$DATA" -l "$BASE/server.log" -o "-h '' -k '$SOCKET' -p $PORT -F" -w start >/dev/null
  HOST="$SOCKET"
fi
STARTED=1
PSQL=("$BINDIR/psql" -X --no-password -v ON_ERROR_STOP=1 -h "$HOST" -p "$PORT" -U shadow_protection_fixture_owner)
"${PSQL[@]}" -d postgres -c 'CREATE DATABASE shadow_protection_fixture;'
"${PSQL[@]}" -d shadow_protection_fixture \
  -f "$TEST/binance-protection-postgres-fixture.sql" \
  -f "$ROOT/sql/124_demo_protection_snapshot.sql" \
  -f "$ROOT/sql/127_demo_trailing_preview.sql" \
  -f "$TEST/binance-protection-postgres-snapshot.sql" \
  -f "$TEST/binance-protection-postgres-trailing.sql" \
  -f "$TEST/binance-protection-postgres-permissions.sql"
echo "PASS: SQL 124/127 snapshot, trailing and PostgreSQL role tests; private cluster will be removed."
