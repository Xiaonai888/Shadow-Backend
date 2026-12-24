import test from 'node:test';
import assert from 'node:assert/strict';
import { evaluateProtectiveFillEvidence } from './protectiveFillEvidence.mjs';

const nowMs = Date.UTC(2026, 11, 24);
const scope = { accountId: '12345678-1234-1234-1234-123456789abc', reservationId: `shd_${'a'.repeat(32)}`, symbol: 'BTCUSDT' };
const draft = { account_id: scope.accountId, reservation_id: scope.reservationId, symbol: scope.symbol,
  entry_price: '100', stop_price: '95', target_price: '115' };
const reservation = { account_id: scope.accountId, id: scope.reservationId, symbol: scope.symbol,
  side: 'BUY', state: 'RECONCILED', quantity: '1' };
const fill = { account_id: scope.accountId, reservation_id: scope.reservationId,
  summary: { status: 'FILLED', quantity: '1.000000000000000000', quoteQuantity: '100', tradeIds: ['5', '6'] } };
const position = { account_id: scope.accountId, symbol: scope.symbol, quantity: '0.999',
  base_asset: 'BTC', quote_asset: 'USDT', last_trade_id: '6', last_executed_at: '2026-12-24T00:00:00.000Z' };
const verification = { status: 'VERIFIED', executionAllowed: false };
const valid = { scope, draft, reservation, fill, position, verification, nowMs };
const run = changes => evaluateProtectiveFillEvidence({ ...valid, ...changes });

test('full verified, scoped fill remains a preview and uses net held quantity', () => {
  assert.deepEqual(run(), { status: 'FILL_EVIDENCE_PREVIEW_ONLY', accountId: scope.accountId,
    reservationId: scope.reservationId, symbol: 'BTCUSDT', ownedBase: '0.999', researchOnly: true, executionAllowed: false });
});

test('accepts safely represented numeric ledger trade ID', () => {
  assert.equal(run({ position: { ...position, last_trade_id: 6 } }).status, 'FILL_EVIDENCE_PREVIEW_ONLY');
  assert.equal(run({ position: { ...position, last_trade_id: 999999999999999999 } }).status, 'TRADE_PROOF_MISMATCH');
});

test('blocked when fill is partial, order not reconciled or verification not successful', () => {
  assert.equal(run({ fill: { ...fill, summary: { ...fill.summary, status: 'CANCELED' } } }).status, 'FILL_NOT_TERMINAL');
  assert.equal(run({ reservation: { ...reservation, state: 'UNKNOWN' } }).status, 'FILL_NOT_TERMINAL');
  assert.equal(run({ verification: { status: 'RECONCILIATION_REQUIRED', executionAllowed: false } }).status, 'LEDGER_NOT_VERIFIED');
});

test('fails closed on mismatched account, duplicate ids and stale ledger proof', () => {
  assert.equal(run({ draft: { ...draft, account_id: '11111111-1111-1111-1111-111111111111' } }).status, 'EVIDENCE_SCOPE_MISMATCH');
  assert.equal(run({ fill: { ...fill, summary: { ...fill.summary, tradeIds: ['5', '5'] } } }).status, 'TRADE_PROOF_MISMATCH');
  assert.equal(run({ position: { ...position, last_trade_id: '7' } }).status, 'TRADE_PROOF_MISMATCH');
  assert.equal(run({ position: { ...position, last_executed_at: '2026-12-25T00:00:00Z' } }).status, 'POSITION_TIME_INVALID');
});

test('rejects impossible quantities, mismatched market and unsafe prices', () => {
  assert.equal(run({ position: { ...position, quantity: '1.001' } }).status, 'POSITION_QUANTITY_MISMATCH');
  assert.equal(run({ fill: { ...fill, summary: { ...fill.summary, quoteQuantity: '0' } } }).status, 'POSITION_QUANTITY_MISMATCH');
  assert.equal(run({ fill: { ...fill, summary: { ...fill.summary, quantity: '0.9' } } }).status, 'POSITION_QUANTITY_MISMATCH');
  assert.equal(run({ position: { ...position, base_asset: 'ETH' } }).status, 'MARKET_SCOPE_MISMATCH');
  assert.equal(run({ draft: { ...draft, stop_price: '100' } }).status, 'PROTECTIVE_PRICE_INVALID');
});
