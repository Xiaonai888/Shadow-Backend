#!/usr/bin/env bash
# A bounded, disposable PostgreSQL regression suite. Never connects to Supabase.
set -euo pipefail
cd "$(dirname "${BASH_SOURCE[0]}")/.."
if [[ "${GITHUB_ACTIONS:-}" != true || "${PGHOST:-}" != 127.0.0.1 ||
      "${PGDATABASE:-}" != shadow_binance_account_ci ||
      "${PGUSER:-}" != postgres || ! "${PGPORT:-}" =~ ^[0-9]{1,5}$ ]]; then
  echo 'Refusing to run outside the isolated GitHub Actions PostgreSQL service.' >&2
  exit 1
fi
export PGCONNECT_TIMEOUT=5 PGOPTIONS='-c statement_timeout=20000 -c lock_timeout=15000'
psqlq() { psql -X -qAt -v ON_ERROR_STOP=1 "$@"; }
check_true() {
  local result
  result="$(psqlq -c "$1")"
  [[ "$result" == t ]] || { printf 'Assertion failed: %s\n' "$2" >&2; exit 1; }
  printf 'PASS: %s\n' "$2"
}
check_true "SELECT current_database()='shadow_binance_account_ci' AND current_user='postgres' AND to_regclass('public.binance_bot_accounts') IS NULL AND inet_server_addr() IS NOT NULL" 'disposable database is empty'

# These are temporary local database roles, not Supabase users or credentials.
psqlq -c 'CREATE ROLE anon NOLOGIN; CREATE ROLE authenticated NOLOGIN; CREATE ROLE service_role NOLOGIN BYPASSRLS;'
for file in \
  sql/060_binance_accounts.sql \
  sql/063_active_account.sql \
  sql/069_order_reservations.sql \
  sql/071_fill_accounting.sql \
  sql/073_position_ledger.sql \
  sql/074_position_verification.sql \
  sql/079_order_security_guards.sql \
  sql/120_account_foundation_guard.sql; do
  psqlq -f "$file"
done
tmp="$(mktemp -d)"
trap 'rm -rf "$tmp"' EXIT

# Run existing account behavior suites against PostgreSQL (not mocked JS).
psqlq -c 'SET ROLE service_role' -f sql/121_staging_account_limit_transaction.sql
psqlq -c 'SET ROLE service_role' -f sql/121_staging_account_switch_guard_transaction.sql
check_true 'SELECT NOT EXISTS(SELECT 1 FROM public.binance_bot_accounts)' 'existing fixtures rolled back'

# Prove the exact old regression before applying the candidate.
if psqlq -f sql/126_staging_account_disconnect_active_guard.sql >"$tmp/baseline.log" 2>&1; then
  echo 'Expected old disconnect regression did not reproduce; review migration.' >&2
  exit 1
fi
if ! grep -q 'ERROR:  ACTIVE_SELECTION_NOT_CLEARED' "$tmp/baseline.log"; then
  cat "$tmp/baseline.log" >&2
  exit 1
fi
echo 'PASS: reproduced old stale active pointer (expected baseline failure)'

# Seed a committed old-style stale pointer to verify migration repair.
legacy='00000000-0000-4000-8000-000000000130'
psqlq -c "SET ROLE service_role; SELECT public.binance_bot_add_account('$legacy','Old fixture','synthetic-fixture'); SELECT public.binance_bot_select_account('$legacy'); UPDATE public.binance_bot_accounts SET connected=false,credentials=NULL WHERE id='$legacy';"
check_true "SELECT EXISTS(SELECT 1 FROM public.binance_bot_active_account WHERE singleton AND account_id='$legacy')" 'old database contains stale selection'
psqlq -f sql/126_account_disconnect_active_guard.sql
# Re-run migration to prove idempotence before exercising the new trigger.
psqlq -f sql/126_account_disconnect_active_guard.sql
check_true "SELECT EXISTS(SELECT 1 FROM public.binance_bot_active_account WHERE singleton AND account_id IS NULL) AND EXISTS(SELECT 1 FROM public.binance_bot_accounts WHERE id='$legacy' AND connected=false AND credentials IS NULL)" 'stale pointer repaired without removing account'
# Delete only the synthetic fixture, in this disposable database.
psqlq -c "DELETE FROM public.binance_bot_accounts WHERE id='$legacy';"
psqlq -f sql/126_staging_account_disconnect_active_guard.sql
psqlq -c 'SET ROLE service_role' -f sql/121_staging_account_limit_transaction.sql
psqlq -c 'SET ROLE service_role' -f sql/121_staging_account_switch_guard_transaction.sql
check_true 'SELECT NOT EXISTS(SELECT 1 FROM public.binance_bot_accounts) AND NOT EXISTS(SELECT 1 FROM public.binance_bot_order_reservations)' 'all functional fixtures rolled back'

# Check actual permissions rather than relying only on a text match.
for role in anon authenticated; do
  if psqlq -c "SET ROLE $role; SELECT public.binance_bot_add_account('00000000-0000-4000-8000-000000000130','Denied','synthetic-fixture')" >"$tmp/$role.log" 2>&1; then
    echo "Unexpected RPC access by $role" >&2; exit 1
  fi
  grep -q 'permission denied for function binance_bot_add_account' "$tmp/$role.log"
done
check_true "SELECT NOT has_function_privilege('anon','public.binance_bot_clear_disconnected_active()','EXECUTE') AND NOT has_function_privilege('authenticated','public.binance_bot_clear_disconnected_active()','EXECUTE') AND has_function_privilege('service_role','public.binance_bot_clear_disconnected_active()','EXECUTE')" 'new trigger helper is service-role only'

# Twelve independent sessions race for ten slots. The temporary blocker
# forces overlap; verify actual waiting sessions before accepting results.
PGAPPNAME=shadow-account-blocker psqlq -c 'BEGIN; SELECT pg_advisory_xact_lock(690063); SELECT pg_sleep(7); COMMIT;' >"$tmp/blocker.log" 2>&1 &
blocker=$!
locked=0
for attempt in {1..30}; do
  if [[ "$(psqlq -c "SELECT EXISTS(SELECT 1 FROM pg_locks l JOIN pg_stat_activity a USING(pid) WHERE a.application_name='shadow-account-blocker' AND l.locktype='advisory' AND l.granted)")" == t ]]; then
    locked=1; break
  fi
  sleep 0.1
done
[[ "$locked" == 1 ]] || { echo 'Could not start concurrency barrier' >&2; exit 1; }
pids=()
for i in {1..12}; do
  id="$(printf '00000000-0000-4000-8000-%012d' "$i")"
  PGAPPNAME="shadow-account-worker-$i" psqlq -c "SET ROLE service_role; SELECT public.binance_bot_add_account('$id','Concurrent fixture $i','synthetic-fixture')" >"$tmp/worker-$i.log" 2>&1 &
  pids+=("$!")
done
overlap=0
for attempt in {1..40}; do
  if [[ "$(psqlq -c "SELECT count(*) >= 2 FROM pg_locks l JOIN pg_stat_activity a USING(pid) WHERE a.application_name LIKE 'shadow-account-worker-%' AND l.locktype='advisory' AND NOT l.granted")" == t ]]; then
    overlap=1; break
  fi
  sleep 0.1
done
wait "$blocker"
accepted=0
rejected=0
for i in {1..12}; do
  if wait "${pids[$((i-1))]}"; then
    [[ "$(cat "$tmp/worker-$i.log")" == t ]] || { cat "$tmp/worker-$i.log" >&2; exit 1; }
    accepted=$((accepted+1))
  else
    grep -q 'ERROR:  ACCOUNT_LIMIT' "$tmp/worker-$i.log" || { cat "$tmp/worker-$i.log" >&2; exit 1; }
    rejected=$((rejected+1))
  fi
done
[[ "$overlap" == 1 && "$accepted" == 10 && "$rejected" == 2 ]] || {
  printf 'Concurrency failed: overlap=%s accepted=%s rejected=%s\n' "$overlap" "$accepted" "$rejected" >&2; exit 1;
}
check_true 'SELECT count(*)=10 FROM public.binance_bot_accounts' '12 concurrent RPC sessions: exactly 10 persisted and 2 rejected'
audit="$(psqlq -f sql/122_account_foundation_final_audit_READ_ONLY.sql)"
[[ "$audit" == 't|t|t|t|t|t|t|t|t|t' ]] || { echo 'Account foundation audit failed' >&2; exit 1; }
echo 'PASS: SQL 122 account foundation catalog/state audit (10/10)'
echo 'Account Foundation isolated PostgreSQL verification passed. No exchange requests.'
