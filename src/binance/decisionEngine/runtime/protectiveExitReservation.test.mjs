import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectiveExitReservation } from './protectiveExitReservation.mjs';
import { orderIntent } from '../../orderIntent.mjs';

const accountId = '12345678-1234-1234-1234-123456789abc';
const entryReservationId = 'shd_' + 'a'.repeat(32);
const controls = { mode: 'SPOT_DEMO', manualStop: false, pendingOrder: false,
  accountSwitchPending: false, entriesPaused: false };
const input = { accountId, entryReservationId, decisionId: 'exit-2026-12-24',
  symbol: 'BTCUSDT', quantity: '0.25000000', trigger: 'STOP_LOSS',
  observedBid: '61000.00', quoteEventMs: 1798153200000, nowMs: 1798153201000, preview: { status: 'STOP_LOSS_PREVIEW', researchOnly: true,
    executionAllowed: false }, controls };
const setup = (response = { data: true, error: null }) => {
  const calls = [];
  const client = { schema: name => { assert.equal(name, 'public'); return {
    rpc: async (fn, args) => { calls.push({ fn, args }); return response; },
  }; } };
  return { client, calls, reserve: createProtectiveExitReservation(client).reserve };
};

test('successful atomic RPC reserves SELL identity but never authorizes submission', async () => {
  const x = setup();
  const out = await x.reserve(input);
  const expected = orderIntent({ accountId, decisionId: input.decisionId, symbol: input.symbol,
    side: 'SELL', quantity: input.quantity });
  assert.equal(out.status, 'EXIT_RESERVED_NOT_SUBMITTED');
  assert.equal(out.reservationId, expected.id);
  assert.equal(out.executionAllowed, false);
  assert.equal(x.calls.length, 1);
  assert.equal(x.calls[0].fn, 'binance_bot_reserve_protective_exit');
  assert.deepEqual(x.calls[0].args, { p_account: accountId, p_entry_reservation: entryReservationId,
    p_exit_id: expected.id, p_trigger: 'STOP_LOSS', p_quantity: input.quantity,
    p_observed_bid: input.observedBid, p_quote_at: new Date(input.quoteEventMs).toISOString() });
});

test('manual stop and pending order block before RPC', async () => {
  for (const key of ['manualStop', 'pendingOrder', 'accountSwitchPending', 'entriesPaused']) {
    const x = setup();
    assert.equal((await x.reserve({ ...input, controls: { ...controls, [key]: true } })).status, 'CONTROL_BLOCKED');
    assert.equal(x.calls.length, 0);
  }
});

test('preview and scope mismatch block without DB calls', async () => {
  for (const changed of [{ preview: { ...input.preview, executionAllowed: true } },
    { trigger: 'TAKE_PROFIT' }, { entryReservationId: 'not-id' },
    { quantity: '-1' }, { observedBid: '0' }, { symbol: 'ETHUSD' },
    { quoteEventMs: input.nowMs - 15000 }, { quoteEventMs: input.nowMs + 1000 }]) {
    const x = setup();
    assert.notEqual((await x.reserve({ ...input, ...changed })).status, 'EXIT_RESERVED_NOT_SUBMITTED');
    assert.equal(x.calls.length, 0);
  }
});

test('failed or unavailable RPC fails closed without retry', async () => {
  for (const response of [{ data: false, error: null }, { data: null, error: Error('db') }]) {
    const x = setup(response);
    const out = await x.reserve(input);
    assert.equal(out.executionAllowed, false);
    assert.equal(x.calls.length, 1);
  }
});

test('client failure is fail-closed and only one call is attempted', async () => {
  let count = 0;
  const client = { schema: () => ({ rpc: () => { count++; throw Error('offline'); } }) };
  const out = await createProtectiveExitReservation(client).reserve(input);
  assert.equal(out.status, 'EXIT_RESERVATION_UNAVAILABLE');
  assert.equal(count, 1);
});
