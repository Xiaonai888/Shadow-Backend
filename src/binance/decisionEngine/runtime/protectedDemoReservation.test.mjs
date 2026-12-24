import test from 'node:test';
import assert from 'node:assert/strict';
import { createProtectedDemoReservation } from './protectedDemoReservation.mjs';

const accountId = '12345678-1234-1234-1234-123456789abc';
const intent = { accountId, decisionId: 'batch99-test', symbol: 'BTCUSDT', side: 'BUY', quantity: '0.001' };
const plan = { ok: true, symbol: 'BTCUSDT', quantity: '0.001', entryPrice: '100', stopPrice: '95', takeProfitPrice: '115', researchOnly: true, executionAllowed: false };
const mocked = rpc => ({ schema(name) { assert.equal(name, 'public'); return { rpc }; } });

test('only the existing guarded reservation plus protective-draft RPC is called', async () => {
  let calls = 0;
  const store = createProtectedDemoReservation(mocked(async (name, args) => {
    calls++;
    assert.equal(name, 'binance_bot_reserve_demo_protected');
    assert.equal(args.p_account, accountId);
    assert.match(args.p_id, /^shd_[0-9a-f]{32}$/);
    assert.equal(args.p_quantity, '0.001');
    assert.equal(args.p_stop, '95');
    assert.equal(args.p_target, '115');
    return { data: true };
  }));
  assert.deepEqual(await store.reserve({ intent, plan }), { status: 'DRAFT_RESERVED_NOT_ARMED', executionAllowed: false });
  assert.equal(calls, 1);
});

test('no RPC for SELL, plan mismatches, missing research boundaries or bad prices', async () => {
  let calls = 0;
  const store = createProtectedDemoReservation(mocked(async () => { calls++; return { data: true }; }));
  const samples = [
    { intent: { ...intent, side: 'SELL' }, plan },
    { intent, plan: { ...plan, symbol: 'ETHUSDT' } },
    { intent, plan: { ...plan, quantity: '0.002' } },
    { intent, plan: { ...plan, stopPrice: '100' } },
    { intent, plan: { ...plan, takeProfitPrice: '90' } },
    { intent, plan: { ...plan, researchOnly: false } },
    { intent, plan: { ...plan, executionAllowed: true } },
    { intent, plan: { ...plan, entryPrice: '1e4' } },
  ];
  for (const x of samples) assert.notEqual((await store.reserve(x)).status, 'DRAFT_RESERVED_NOT_ARMED');
  assert.equal(calls, 0);
});

test('duplicate reservation is rejected without exposing a candidate to execution', async () => {
  const store = createProtectedDemoReservation(mocked(async () => ({ data: false })));
  assert.deepEqual(await store.reserve({ intent, plan }), { status: 'PROTECTED_RESERVATION_REJECTED', executionAllowed: false });
});

test('storage errors fail closed with no retry', async () => {
  let calls = 0;
  const store = createProtectedDemoReservation(mocked(async () => { calls++; throw Error('DB_DOWN'); }));
  assert.deepEqual(await store.reserve({ intent, plan }), { status: 'PROTECTED_RESERVATION_UNAVAILABLE', executionAllowed: false });
  assert.equal(calls, 1);
});

test('no account leakage and malformed intents fail without I/O', async () => {
  let calls = 0;
  const store = createProtectedDemoReservation(mocked(async () => { calls++; return { data: true }; }));
  assert.equal((await store.reserve({ intent: { ...intent, accountId: 'bad' }, plan })).status, 'INVALID_PROTECTED_INPUT');
  assert.equal(calls, 0);
});
