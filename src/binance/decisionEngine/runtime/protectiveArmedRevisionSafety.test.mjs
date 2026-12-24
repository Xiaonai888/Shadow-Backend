import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const sql = readFileSync(new URL('../../../../sql/119_require_armed_exit_revision.sql', import.meta.url), 'utf8');
const guardIsCurrent = ({armedTradeId, armedAt, lastTradeId, lastAt, positionTradeId, positionAt}) =>
  armedTradeId !== null && armedAt !== null && armedTradeId === lastTradeId &&
  armedAt === lastAt && positionTradeId === lastTradeId && positionAt === lastAt;

const state = {armedTradeId:'10', armedAt:'2026-12-24T00:00:00Z',
  lastTradeId:'10', lastAt:'2026-12-24T00:00:00Z',
  positionTradeId:'10', positionAt:'2026-12-24T00:00:00Z'};

test('current arm marker and position revision can match (SQL still requires independent ledger/risk checks)', () => {
  assert.equal(guardIsCurrent(state), true);
  assert.match(sql, /binance_bot_verify_position_order/);
  assert.match(sql, /binance_bot_reserve_demo_guarded/);
});

test('after a partial SELL advances the position revision, stale arm marker blocks a second reserve', () => {
  const partial = {...state, lastTradeId:'11', lastAt:'2026-12-24T01:00:00Z',
    positionTradeId:'11', positionAt:'2026-12-24T01:00:00Z'};
  assert.equal(guardIsCurrent(partial), false);
  assert.match(sql, /v\.armed_trade_id IS DISTINCT FROM v\.last_trade_id/);
  assert.match(sql, /v\.armed_executed_at IS DISTINCT FROM v\.last_executed_at/);
});

test('unarmed, half-armed and mismatched position always deny', () => {
  for (const candidate of [
    {...state,armedTradeId:null,armedAt:null},
    {...state,armedTradeId:null},
    {...state,armedAt:null},
    {...state,positionTradeId:'12'},
    {...state,positionAt:'2026-12-24T02:00:00Z'},
    {...state,lastTradeId:'12'},
    {...state,lastAt:'2026-12-24T02:00:00Z'},
  ]) assert.equal(guardIsCurrent(candidate), false);
});

test('mismatched claim/entry identity and unresolved order checks remain enforced in SQL', () => {
  assert.match(sql, /p_entry_reservation = p_exit_id/);
  assert.match(sql, /WHERE s\.account_id=p_account AND s\.reservation_id=p_entry_reservation/);
  assert.match(sql, /c\.entry_reservation_id=p_entry_reservation/);
  assert.match(sql, /p_exit_id,v\.symbol,'SELL',p_quantity/);
});

test('the SQL cannot submit exchange orders or create a scheduler', () => {
  assert.doesNotMatch(sql, /https?:\/\//);
  assert.doesNotMatch(sql, /\bpg_cron\b|\bhttp_post\b|\bnet\.http_post\b/);
  assert.match(sql, /INSERT INTO public\.binance_bot_protective_exit_claims/);
});
