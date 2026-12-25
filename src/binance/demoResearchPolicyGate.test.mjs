import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoResearchPolicyGate } from './demoResearchPolicyGate.mjs';
import { NOW, controls, protective, riskConfig, strategyConfig } from './decisionEngine/verification/decisionFixtures.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
function observation(at = NOW) {
  return { selectedAccountId: id, databaseEnabled: true, pending: false, observedAt: at,
    policy: { accountId: id, controlsAt: at, revision: 'offline-policy-v1',
      researchOnly: true, executionAllowed: false,
      batch: { symbols: ['BTCUSDT'], interval: '5m', controls: { ...controls },
        marketConfig: { maxAgeMs: 15000, maxSpreadBps: 10, trendGapPercent: .1, highAtrPercent: 10 },
        strategyConfig: { ...strategyConfig } }, riskConfig: { ...riskConfig }, protectivePlans: [{ ...protective }]
    }
  };
}

test('gate defaults disabled; trusted immutable policy is scoped to one lease and account', () => {
  const gate = createDemoResearchPolicyGate({ accountId: id, clock: () => NOW });
  assert.equal(gate.begin().status, 'DISABLED');
  const original = observation();
  assert.equal(gate.publish(original), true);
  assert.equal(gate.accountEnabled({ accountId: id }), false);
  const lease = gate.begin();
  assert.equal(lease.status, 'READY');
  assert.equal(gate.begin().status, 'BUSY');
  assert.equal(gate.accountEnabled({ accountId: other }), false);
  assert.equal(gate.accountEnabled({ accountId: id }), true);
  original.policy.protectivePlans[0].entryPrice = '1';
  assert.equal(gate.policyFor({ accountId: id, nowMs: NOW }).protectivePlans[0].entryPrice, '100');
  assert.throws(() => gate.policyFor({ accountId: other, nowMs: NOW }));
  gate.end({});
  assert.equal(gate.begin().status, 'BUSY');
  gate.end(lease.token);
  assert.equal(gate.accountEnabled({ accountId: id }), false);
});

test('invalid account/control/geometry and unverified time revoke previous authority', () => {
  for (const edit of [
    o => { o.selectedAccountId = other; }, o => { o.databaseEnabled = false; },
    o => { o.pending = true; }, o => { o.policy.batch.controls.manualStop = true; },
    o => { o.policy.executionAllowed = true; }, o => { o.policy.controlsAt--; },
    o => { o.policy.protectivePlans[0].stopPrice = '101'; }
  ]) {
    let now = NOW;
    const gate = createDemoResearchPolicyGate({ accountId: id, clock: () => now });
    assert.equal(gate.publish(observation(now)), true);
    const lease = gate.begin(); now++;
    const invalid = observation(now); edit(invalid);
    assert.equal(gate.publish(invalid), false);
    assert.equal(gate.isCurrent(lease.token), false);
    gate.end(lease.token);
    assert.equal(gate.begin().status, 'DISABLED');
  }
});

test('new policy observation invalidates in-flight snapshot; replay cannot restore it', () => {
  let now = NOW;
  const gate = createDemoResearchPolicyGate({ accountId: id, clock: () => now });
  const original = observation(now);
  assert.equal(gate.publish(original), true);
  const lease = gate.begin();
  now++;
  assert.equal(gate.publish(observation(now)), true);
  assert.equal(gate.isCurrent(lease.token), false);
  assert.throws(() => gate.policyFor({ accountId: id, nowMs: now }));
  assert.equal(gate.begin().status, 'BUSY');
  gate.end(lease.token);
  assert.equal(gate.publish(original), false);
  assert.equal(gate.begin().status, 'DISABLED');
  now++;
  assert.equal(gate.publish(observation(now)), true);
  gate.revoke();
  assert.equal(gate.publish(observation(now)), false);
});

test('expiry and clock rollback fail closed; shutdown is terminal', () => {
  let now = NOW;
  const gate = createDemoResearchPolicyGate({ accountId: id, clock: () => now });
  assert.equal(gate.publish(observation(now)), true);
  const lease = gate.begin();
  now += 15001;
  assert.equal(gate.isCurrent(lease.token), false);
  gate.end(lease.token);
  now -= 15000;
  assert.equal(gate.publish(observation(now)), false);
  now = NOW + 15002;
  assert.equal(gate.publish(observation(now)), true);
  gate.close();
  now++;
  assert.equal(gate.publish(observation(now)), false);
  assert.equal(gate.begin().status, 'DISABLED');
});
