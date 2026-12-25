import test from 'node:test';
import assert from 'node:assert/strict';
import { completeCalls, flush, scheduledResearchFixture } from './demoScheduledResearchIntegrationFixture.mjs';

test('actual assembled scheduler performs one mock durable research scan per slot', async () => {
  const f = scheduledResearchFixture();
  assert.equal(f.scheduler.start(), true);
  try {
    assert.deepEqual(f.calls, []);
    f.advance(); f.fire(); await flush();
    assert.equal(f.scheduler.status().lastStatus, 'COMPLETE');
    assert.deepEqual(f.calls, completeCalls);
    assert.equal(f.scheduler.status().executionAllowed, false);
    f.fire(); await flush();
    assert.equal(f.scheduler.status().lastStatus, 'ALREADY_ATTEMPTED');
    assert.deepEqual(f.calls, completeCalls);
    f.advance(); f.fire(); await flush();
    assert.equal(f.scheduler.status().lastStatus, 'COMPLETE');
    assert.deepEqual(f.calls, [...completeCalls, ...completeCalls]);
    assert.equal(f.claimed.size, 2);
  } finally { await f.scheduler.stop(); }
});

test('two hosts using a shared mock claim store cannot scan the same slot twice', async () => {
  const claimed = new Set();
  const a = scheduledResearchFixture({ claimed });
  const b = scheduledResearchFixture({ claimed });
  a.scheduler.start(); b.scheduler.start();
  try {
    a.advance(); b.advance(); a.fire(); b.fire(); await flush();
    assert.equal(claimed.size, 1);
    assert.deepEqual([a.calls.length, b.calls.length].sort((x,y) => x-y), [1, completeCalls.length]);
    assert.deepEqual([a.scheduler.status().lastStatus, b.scheduler.status().lastStatus].sort(),
      ['COMPLETE', 'NOT_COMPLETED']);
  } finally { await Promise.all([a.scheduler.stop(), b.scheduler.stop()]); }
});

test('direct host response is sanitized and does not expose research report data', async () => {
  const f = scheduledResearchFixture();
  const result = await f.host(f.request());
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { status: 'RESEARCH_REPORT_READY', mode: 'SPOT_DEMO',
    researchOnly: true, executionAllowed: false });
  assert.deepEqual(f.calls, completeCalls);
});
