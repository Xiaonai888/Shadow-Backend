import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const root = new URL('../../../../sql/', import.meta.url);
const source = readFileSync(new URL('119_require_armed_exit_revision.sql', root), 'utf8');
const verify = readFileSync(new URL('119_verify_require_armed_exit_revision.sql', root), 'utf8');
const audit = readFileSync(new URL('119_audit_protective_revision_state.sql', root), 'utf8');
const body = source.slice(source.indexOf('CREATE OR REPLACE FUNCTION'));

test('migration is an in-place replacement, not an additional exit reservation path', () => {
  assert.match(source, /CREATE OR REPLACE FUNCTION public\.binance_bot_reserve_protective_exit\(/);
  assert.doesNotMatch(source, /DROP FUNCTION/);
  assert.match(source, /BEGIN;[\s\S]*COMMIT;/);
  assert.match(body, /LANGUAGE plpgsql VOLATILE SECURITY DEFINER SET search_path = ''/);
});

test('arm evidence is independently bound to exact current position revision', () => {
  for (const text of [
    'v.armed_trade_id IS NULL', 'v.armed_executed_at IS NULL',
    'v.armed_trade_id IS DISTINCT FROM v.last_trade_id',
    'v.armed_executed_at IS DISTINCT FROM v.last_executed_at',
    'v.owned_last_trade_id IS DISTINCT FROM v.last_trade_id',
    'v.owned_last_executed_at IS DISTINCT FROM v.last_executed_at',
    'v.owned_quantity <> v.quantity', 'v.quantity <> p_quantity',
  ]) assert.ok(body.includes(text), `missing: ${text}`);
});

test('revision verification happens before guarded exit reservation', () => {
  const armCheck = body.indexOf('v.armed_trade_id IS DISTINCT FROM v.last_trade_id');
  const ledgerCheck = body.indexOf('binance_bot_verify_position_order');
  const claimCheck = body.indexOf('binance_bot_protective_exit_claims c');
  const reserve = body.indexOf('binance_bot_reserve_demo_guarded');
  const insert = body.indexOf('INSERT INTO public.binance_bot_protective_exit_claims');
  assert.ok(armCheck > 0 && armCheck < ledgerCheck && ledgerCheck < claimCheck && claimCheck < reserve && reserve < insert);
});

test('existing lock order, quote checks, stop and target checks remain', () => {
  assert.ok(body.indexOf('pg_advisory_xact_lock(690063)') < body.indexOf('pg_advisory_xact_lock(730071)'));
  assert.match(body, /p_quote_at > pg_catalog\.now\(\) \+ interval '2 seconds'/);
  assert.match(body, /pg_catalog\.now\(\) - p_quote_at > interval '15 seconds'/);
  assert.match(body, /p_trigger='STOP_LOSS' AND p_observed_bid > v.stop_price/);
  assert.match(body, /p_trigger='TAKE_PROFIT' AND p_observed_bid < v.target_price/);
  assert.match(body, /FOR UPDATE OF s,p/);
});

test('service-role-only permission contract is explicitly checked', () => {
  assert.match(source, /REVOKE ALL ON FUNCTION[\s\S]*FROM PUBLIC, anon, authenticated/);
  assert.match(source, /GRANT EXECUTE ON FUNCTION[\s\S]*TO service_role/);
  for (const token of ['anon_denied', 'authenticated_denied', 'service_role_allowed',
    'arm_trade_revision_enforced', 'arm_time_revision_enforced']) assert.ok(verify.includes(token));
});

test('audit is read-only and reveals counts rather than account identities', () => {
  assert.match(audit, /SELECT[\s\S]*protective_bindings/);
  assert.match(audit, /claims_with_missing_binding/);
  assert.doesNotMatch(audit, /\b(DELETE|UPDATE|INSERT|TRUNCATE|ALTER)\s+(?:INTO|TABLE|public|binance_)/i);
});
