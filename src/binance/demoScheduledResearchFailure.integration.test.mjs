import test from 'node:test';
import assert from 'node:assert/strict';
import { flush, scheduledResearchFixture } from './demoScheduledResearchIntegrationFixture.mjs';

test('default off and unauthenticated host request do not access dependencies', async () => {
  const f = scheduledResearchFixture({ disabled: true });
  assert.equal(f.scheduler.start(), false);
  assert.equal((await f.host({ ...f.request(), authorization: 'invalid' })).status, 401);
  assert.equal((await f.host(f.request())).body.status, 'DISABLED');
  assert.deepEqual(f.timerCounts(), { registered: 0, removed: 0 });
  assert.deepEqual(f.calls, []);
});

test('denied or failed durable claim makes no policy, ledger, credential or exchange request', async () => {
  for (const opts of [{ denyClaim: true }, { claimError: true }]) {
    const f = scheduledResearchFixture(opts);
    f.scheduler.start();
    try {
      f.advance(); f.fire(); await flush();
      assert.equal(f.scheduler.status().lastStatus, 'NOT_COMPLETED');
      assert.deepEqual(f.calls, ['claim']);
    } finally { await f.scheduler.stop(); }
  }
});

test('stale trusted policy fails before account or exchange reads', async () => {
  const f = scheduledResearchFixture({ stalePolicy: true });
  f.scheduler.start();
  try {
    f.advance(); f.fire(); await flush();
    assert.equal(f.scheduler.status().lastStatus, 'NOT_COMPLETED');
    assert.deepEqual(f.calls, ['claim', 'policy']);
  } finally { await f.scheduler.stop(); }
});

test('stop gate during signed balance read prevents any later market scan', async () => {
  const f = scheduledResearchFixture({ onBalance: ({ stop }) => stop() });
  f.scheduler.start();
  try {
    f.advance(); f.fire(); await flush();
    assert.notEqual(f.scheduler.status().lastStatus, 'COMPLETE');
    assert.deepEqual(f.calls, ['claim', 'policy', 'ledger', 'credentials', 'vault', 'balance']);
  } finally { await f.scheduler.stop(); }
});

test('account disabled before tick consumes no claim', async () => {
  const f = scheduledResearchFixture();
  f.scheduler.start();
  try {
    f.stopAccount(); f.advance(); f.fire(); await flush();
    assert.equal(f.scheduler.status().lastStatus, 'NOT_COMPLETED');
    assert.deepEqual(f.calls, []);
  } finally { await f.scheduler.stop(); }
});
