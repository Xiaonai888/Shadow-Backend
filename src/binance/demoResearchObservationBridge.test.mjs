import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoResearchObservationBridge } from './demoResearchObservationBridge.mjs';
import { createDemoResearchPolicyGate } from './demoResearchPolicyGate.mjs';
import { NOW, controls, protective, riskConfig, strategyConfig } from './decisionEngine/verification/decisionFixtures.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const ledger = at => ({ accountId: id, at, status: 'LEDGER_READY', databaseEnabled: true,
  pending: false, researchOnly: true, executionAllowed: false });
function policy(at) {
  return { accountId: id, controlsAt: at, revision: 'trusted-v1', researchOnly: true,
    executionAllowed: false, batch: { symbols: ['BTCUSDT'], interval: '5m',
      controls: { ...controls }, marketConfig: { maxAgeMs: 15000, maxSpreadBps: 10,
        trendGapPercent: .1, highAtrPercent: 10 }, strategyConfig: { ...strategyConfig } },
    riskConfig: { ...riskConfig }, protectivePlans: [{ ...protective }] };
}
function fixture({ read, makePolicy = policy, accountOn = true } = {}) {
  let now = NOW, enabled = accountOn, reads = 0;
  const gate = createDemoResearchPolicyGate({ accountId: id, clock: () => now });
  const bridge = createDemoResearchObservationBridge({ accountId: id,
    ledgerFor: { async read() { reads++; return read ? read(() => now, ms => { now += ms; }) : ledger(now); } },
    policyFor: ({ ledger: row }) => makePolicy(row.at, () => now),
    publish: gate.publish, revoke: gate.revoke, enabled: () => enabled, clock: () => now });
  return { bridge, gate, reads: () => reads, advance: ms => { now += ms; },
    stop: () => { enabled = false; bridge.revoke(); } };
}

test('defaults off and never reads ledger without authority', async () => {
  const f = fixture({ accountOn: false });
  assert.equal((await f.bridge.refresh()).status, 'DISABLED');
  assert.equal(f.reads(), 0);
  assert.equal(f.gate.begin().status, 'DISABLED');
});

test('verified fresh ledger and independently provided policy publish through gate', async () => {
  const f = fixture({ read: (getNow, advance) => {
    advance(2); // DB observation arrives strictly AFTER the revocation watermark
    return ledger(getNow());
  } });
  assert.equal((await f.bridge.refresh()).status, 'READY');
  const lease = f.gate.begin();
  assert.equal(lease.status, 'READY');
  assert.equal(f.gate.policyFor({ accountId: id, nowMs: NOW+2 }).revision, 'trusted-v1');
  f.gate.end(lease.token);
  f.bridge.revoke();
  assert.equal(f.gate.begin().status, 'DISABLED');
});

test('in-flight account stop revokes policy and cannot resurrect a pending read', async () => {
  let resolve;
  const wait = new Promise(r => { resolve = r; });
  const f = fixture({ read: () => wait });
  const promise = f.bridge.refresh();
  f.stop();
  resolve(ledger(NOW));
  assert.notEqual((await promise).status, 'READY');
  assert.equal(f.gate.begin().status, 'DISABLED');
});

test('wrong account, pending orders, async policy and changed controls all fail closed', async () => {
  const bad = [
    fixture({ read: n => ({ ...ledger(n()), accountId: other }) }),
    fixture({ read: n => ({ ...ledger(n()), pending: true }) }),
    fixture({ makePolicy: at => Promise.resolve(policy(at)) }),
    fixture({ makePolicy: at => ({ ...policy(at), batch: { ...policy(at).batch,
      controls: { ...controls, manualStop: true } } }) })
  ];
  for (const f of bad) {
    assert.notEqual((await f.bridge.refresh()).status, 'READY');
    assert.equal(f.gate.begin().status, 'DISABLED');
  }
});

test('close is permanent and does not call authority again', async () => {
  const f = fixture();
  f.bridge.close();
  assert.equal((await f.bridge.refresh()).status, 'CLOSED');
  assert.equal(f.reads(), 0);
});
