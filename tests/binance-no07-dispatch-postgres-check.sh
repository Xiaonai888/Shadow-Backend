#!/usr/bin/env bash
# Stage 226: NO07 revision-bound rearm. Private, disposable PostgreSQL only.
# NEVER point this runner at Supabase, Render, staging, or any existing DB.
set -euo pipefail
[[ $# -eq 0 ]] || { echo 'Arguments/external database connections forbidden' >&2; exit 2; }
[[ "$(id -u)" -ne 0 ]] || { echo 'Must run as a non-root user' >&2; exit 2; }
ROOT="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd)"
BINDIR="${PG_BINDIR:-$(pg_config --bindir 2>/dev/null || true)}"
for tool in initdb pg_ctl psql; do
  [[ -x "${BINDIR}/${tool}" ]] || { echo "Missing PostgreSQL executable: ${tool}" >&2; exit 2; }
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
  sql/204_demo_partial_sell_revision_bound_arm_STAGING.sql
  tests/binance-no07-dispatch-fixture.sql
  sql/085_demo_risk_state.sql
  sql/192_demo_dispatch_claim_STAGING.sql
  sql/205_demo_protective_sell_dispatch_STAGING.sql
  tests/binance-no07-dispatch-denials.sql
  tests/binance-no07-dispatch-permissions.sql
  tests/binance-no07-dispatch-success.sql
)
for file in "${FILES[@]}"; do
  [[ -r "${ROOT}/${file}" ]] || { echo "Missing dependency: ${file}" >&2; exit 2; }
done
# Force private socket; inherited PG* environment cannot redirect SQL elsewhere.
unset PGHOST PGHOSTADDR PGPORT PGDATABASE PGUSER PGPASSWORD PGPASSFILE \
  PGSERVICE PGSERVICEFILE PGOPTIONS PGSSLMODE PGSSLROOTCERT PGSSLCERT PGSSLKEY
umask 077
BASE="$(mktemp -d /tmp/shadow-no07-revision-bound.XXXXXXXX)"
DATA="${BASE}/data"; SOCKET="${BASE}/socket"; mkdir -m 700 "${SOCKET}"
STARTED=0
cleanup() {
  code=$?; trap - EXIT INT TERM
  if (( STARTED )) || [[ -f "${DATA}/postmaster.pid" ]]; then
    if ! "${BINDIR}/pg_ctl" -D "${DATA}" -m immediate -w stop >/dev/null 2>&1; then
      echo "STOP FAILED: preserving isolated cluster at ${BASE}" >&2
      exit 1
    fi
  fi
  if (( code != 0 )); then
    echo 'Stage 226 PostgreSQL failed; isolated server log tail:' >&2
    tail -n 24 "${BASE}/server.log" >&2 || :
  fi
  rm -rf -- "${BASE}"
  exit "${code}"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM
"${BINDIR}/initdb" -D "${DATA}" -U shadow_no07_fixture_owner -A trust \
  --no-locale --encoding=UTF8 --no-sync >/dev/null
"${BINDIR}/pg_ctl" -D "${DATA}" -l "${BASE}/server.log" \
  -o "-h '' -k '${SOCKET}' -p 55449 -F" -w start >/dev/null
STARTED=1
PSQL=("${BINDIR}/psql" -X --no-password -v ON_ERROR_STOP=1 \
  -h "${SOCKET}" -p 55449 -U shadow_no07_fixture_owner)
"${PSQL[@]}" -d postgres -c 'CREATE DATABASE shadow_binance_no07_fixture;'
for file in "${FILES[@]}"; do
  echo "Stage 226 PostgreSQL: ${file}"
  "${PSQL[@]}" -d shadow_binance_no07_fixture -f "${ROOT}/${file}"
done
printf '%s\n' 'PASS Stage 226: SQL 205 dispatch verification'
