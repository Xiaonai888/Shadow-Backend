import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoResearchLedgerAuthority } from './demoResearchLedgerAuthority.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const NOW = 1800000000000;
const valid = () => ({ accountId: id, mode: 'SPOT_DEMO', status: 'LEDGER_READY',
  at: NOW, researchOnly: true, executionAllowed: false, databaseEnabled: true,
  pending: false, maxDailyLoss: '100', dailyPnl: '0', positions: [] });
function fixture(value = valid()) {
  let calls = 0, clock = NOW;
  const client = { schema(name) {
    assert.equal(name, 'public');
    return { async rpc(name, args) {
      calls++;
      assert.equal(name, 'binance_bot_research_account_ledger_snapshot');
      assert.deepEqual(args, { p_account: id });
      return { data: value, error: null };
    } };
  } };
  return { authority: createDemoResearchLedgerAuthority({ client, accountId: id, clock: () => clock }),
    calls: () => calls, setClock: n => { clock = n; } };
}

test('accepts only validated active demo ledger and exposes no position details', async () => {
  const f = fixture();
  assert.deepEqual(await f.authority.read(), { accountId: id, at: NOW, databaseEnabled: true,
    pending: false, status: 'LEDGER_READY', researchOnly: true, executionAllowed: false });
  assert.equal(f.calls(), 1);
});

test('denies wrong account, stopped control, pending order and daily-loss limit', async () => {
  for (const patch of [{ accountId: other }, { status: 'CONTROL_BLOCKED' },
    { databaseEnabled: false }, { pending: true }, { dailyPnl: '-100' },
    { executionAllowed: true }, { positions: Array.from({ length: 11 }, () => ({})) }]) {
    const f = fixture({ ...valid(), ...patch });
    await assert.rejects(f.authority.read(), /LEDGER_AUTHORITY_UNAVAILABLE/);
  }
});

test('rejects stale and future observations', async () => {
  const old = fixture({ ...valid(), at: NOW - 15001 });
  await assert.rejects(old.authority.read(), /LEDGER_AUTHORITY_UNAVAILABLE/);
  const future = fixture({ ...valid(), at: NOW + 1 });
  await assert.rejects(future.authority.read(), /LEDGER_AUTHORITY_UNAVAILABLE/);
});

test('one slow RPC cannot overlap another or finish with an expired observation', async () => {
  let resume, requested = 0, now = NOW;
  const waiting = new Promise(resolve => { resume = resolve; });
  const client = { schema() { return { async rpc() { requested++; await waiting; return { data: valid(), error: null }; } }; } };
  const a = createDemoResearchLedgerAuthority({ client, accountId: id, clock: () => now });
  const first = a.read();
  await assert.rejects(a.read(), /LEDGER_AUTHORITY_BUSY/);
  now += 15001;
  resume();
  await assert.rejects(first, /LEDGER_AUTHORITY_UNAVAILABLE/);
  assert.equal(requested, 1);
});
