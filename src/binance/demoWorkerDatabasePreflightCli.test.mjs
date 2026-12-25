import test from 'node:test';
import assert from 'node:assert/strict';
import { runDatabasePreflightCli as cli } from './demoWorkerDatabasePreflightCli.mjs';
import { accountId, ledger, policy, preflightFixture } from './demoWorkerDatabasePreflightFixture.mjs';

const env = { SHADOW_BINANCE_RESEARCH_ACCOUNT_ID: accountId };
test('explicit CLI acknowledgement is required before loading the client', async () => {
  for (const args of [[], ['--live'], ['--read-only', '--extra']]) {
    const lines = [];
    assert.equal(await cli({ args, env, loadClient: async () => assert.fail('client loaded'),
      write: x => lines.push(JSON.parse(x)) }), 1);
    assert.equal(lines[0].ledger, 'EXPLICIT_READ_ONLY_REQUIRED');
  }
});

test('missing account blocks client load', async () => {
  assert.equal(await cli({ args: ['--read-only'], env: {}, loadClient: async () => assert.fail('loaded'),
    write: () => {} }), 1);
});

test('CLI distinguishes ready, blocked and failed while flags stay absent', async () => {
  for (const [data, error, expected, status] of [
    [policy(), null, 0, 'READY_READ_ONLY'], [null, null, 2, 'BLOCKED'],
    [policy(), { message: 'private' }, 1, 'FAILED']
  ]) {
    // Use timestamps close to the real CLI clock.
    const instant = Date.now();
    const f = preflightFixture({ ledgerData: { ...ledger(), at: instant },
      policyData: data && { ...data, controlsAt: instant }, policyError: error });
    const lines = [];
    assert.equal(await cli({ args: ['--read-only'], env,
      loadClient: async () => f.options.client, write: x => lines.push(x) }), expected);
    assert.equal(lines.length, 1);
    assert.equal(JSON.parse(lines[0]).status, status);
    assert.equal(lines[0].includes(accountId), false);
    assert.equal(lines[0].includes('private'), false);
    assert.deepEqual(f.calls, ['ledger', 'policy']);
  }
});

test('client initialization failure reports only a safe stage', async () => {
  let output;
  assert.equal(await cli({ args: ['--read-only'], env,
    loadClient: async () => { throw Error('private credential'); },
    write: x => { output = x; } }), 1);
  assert.equal(JSON.parse(output).ledger, 'CLIENT_UNAVAILABLE');
  assert.equal(output.includes('private credential'), false);
});
