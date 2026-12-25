import test from 'node:test';
import assert from 'node:assert/strict';
import { runDemoWorkerDatabasePreflight as run } from './demoWorkerDatabasePreflight.mjs';
import { accountId, now, ledger, policy, preflightFixture } from './demoWorkerDatabasePreflightFixture.mjs';

test('read-only preflight uses exactly two RPCs and returns no private data', async () => {
  const f = preflightFixture();
  assert.deepEqual(await run(f.options), { status: 'READY_READ_ONLY', ledger: 'READY',
    policy: 'VALID_RESEARCH_POLICY', readOnly: true, researchOnly: true, executionAllowed: false });
  assert.deepEqual(f.calls, ['ledger', 'policy']);
});

test('all database ledger denials stay blocked even with valid policy', async () => {
  for (const status of ['ACCOUNT_NOT_ACTIVE', 'CONTROL_BLOCKED', 'PENDING_ORDER',
    'POSITION_LIMIT', 'UNSUPPORTED_LEDGER', 'DAILY_LOSS_BLOCKED']) {
    const f = preflightFixture({ ledgerData: { ...ledger(), status } });
    const result = await run(f.options);
    assert.equal(result.status, 'BLOCKED');
    assert.equal(result.ledger, status);
    assert.deepEqual(f.calls, ['ledger', 'policy']);
  }
});

test('null policy is blocked, even if ledger ready', async () => {
  const f = preflightFixture({ policyData: null });
  assert.equal((await run(f.options)).policy, 'NOT_APPROVED_OR_BLOCKED');
  assert.equal((await run(f.options)).status, 'BLOCKED');
});

test('malformed ledger or wrong scope does not reach the policy RPC', async () => {
  for (const patch of [{ accountId: 'wrong' }, { mode: 'LIVE' }, { at: now + 1 },
    { at: now - 15001 }, { executionAllowed: true }, { pending: true },
    { dailyPnl: '-100' }, { status: 'UNKNOWN_STATUS' }]) {
    const f = preflightFixture({ ledgerData: { ...ledger(), ...patch } });
    assert.equal((await run(f.options)).ledger, 'INVALID_RESPONSE');
    assert.deepEqual(f.calls, ['ledger']);
  }
});

test('bad or stale policy cannot become ready', async () => {
  for (const patch of [{ accountId: 'wrong' }, { controlsAt: now - 1 },
    { controlsAt: now + 1 }, { executionAllowed: true }, { protectivePlans: [] },
    { batch: { ...policy().batch, controls: { ...policy().batch.controls, manualStop: true } } }]) {
    const f = preflightFixture({ policyData: { ...policy(), ...patch } });
    const r = await run(f.options);
    assert.equal(r.status, 'FAILED');
    assert.equal(r.policy, 'INVALID_RESPONSE');
  }
});

test('RPC errors are redacted and never retried', async () => {
  for (const stage of ['ledger', 'policy']) {
    const f = preflightFixture({ [stage + 'Error']: { message: 'private-text' } });
    const r = await run(f.options);
    assert.equal(r[stage], 'RPC_FAILED');
    assert.equal(r.status, 'FAILED');
    assert.equal(JSON.stringify(r).includes('private-text'), false);
    assert.deepEqual(f.calls, stage === 'ledger' ? ['ledger'] : ['ledger', 'policy']);
  }
});

test('deadline aborts real-style builder, no policy call or retry', async () => {
  let signal, calls = 0;
  const client = { schema() { return { rpc() {
    calls++;
    return { abortSignal(value) { signal = value; return new Promise(() => {}); } };
  } }; }, rpc() { assert.fail('policy call'); } };
  const r = await run({ client, accountId, timeoutMs: 10, clock: () => now });
  assert.equal(r.ledger, 'RPC_FAILED');
  assert.equal(signal.aborted, true);
  assert.equal(calls, 1);
});

test('invalid config makes no RPC', async () => {
  const f = preflightFixture();
  assert.equal((await run({ ...f.options, accountId: 'invalid' })).ledger, 'INVALID_CONFIG');
  assert.deepEqual(f.calls, []);
});
