import test from 'node:test';
import assert from 'node:assert/strict';
import { createDemoScheduledResearchShutdown } from './demoScheduledResearchShutdown.mjs';
import { completeCalls, flush, scheduledResearchFixture } from './demoScheduledResearchIntegrationFixture.mjs';

test('shared host rejects overlap, scheduler shutdown drains current tick and cancels callbacks', async () => {
  let release;
  const balance = new Promise(resolve => { release = resolve; });
  const f = scheduledResearchFixture({ onBalance: () => balance });
  f.scheduler.start(); f.advance();
  const queued = f.timerCallback();
  f.fire(); await flush();
  let stopped;
  try {
    assert.equal(f.scheduler.status().inFlight, true);
    assert.equal((await f.host(f.request())).status, 409);
    assert.equal(f.calls.filter(x => x === 'claim').length, 1);
    const stop = createDemoScheduledResearchShutdown({ scheduler: f.scheduler });
    stopped = stop();
    assert.equal(stop(), stopped);
    let drained = false;
    stopped.then(() => { drained = true; });
    await flush();
    assert.equal(drained, false);
    assert.equal(f.scheduler.status().running, false);
    queued(); // stale timer callback must not launch another request
    release();
    await stopped;
    assert.equal(drained, true);
    assert.equal(f.scheduler.status().inFlight, false);
    assert.deepEqual(f.calls, completeCalls);
    assert.deepEqual(f.timerCounts(), { registered: 1, removed: 1 });
  } finally { release(); await (stopped ?? f.scheduler.stop()); }
});

test('turning scheduling off starts no new research tick even if timer is already registered', async () => {
  const f = scheduledResearchFixture();
  f.scheduler.start();
  try {
    f.env.SHADOW_BINANCE_SCHEDULE_ENABLED = 'false';
    f.advance(); f.fire(); await flush();
    assert.equal(f.scheduler.status().lastStatus, 'DISABLED');
    assert.deepEqual(f.calls, []);
  } finally { await f.scheduler.stop(); }
});
