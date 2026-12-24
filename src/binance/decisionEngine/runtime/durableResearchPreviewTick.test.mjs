import test from 'node:test';
import assert from 'node:assert/strict';
import { createDurableResearchPreviewTick } from './durableResearchPreviewTick.mjs';

const validReport = () => ({ status: 'RESEARCH_REPORT_READY', researchOnly: true, executionAllowed: false,
  scanned: 1, returned: 1, omitted: 0,
  items: [{symbol: 'BTCUSDT', status: 'WAIT', reason: 'RESEARCH_ONLY', researchOnly: true, executionAllowed: false}] });
function fixture({ claimResult = true, enabled = () => true, report = validReport, preview } = {}) {
  let claims = 0, previews = 0;
  const runtime = { preview: async () => { previews++; return preview ? await preview() : report(); } };
  const worker = createDurableResearchPreviewTick({ claim: async () => { claims++; return claimResult; },
    runtime, enabled, clock: () => 1200000 });
  return { worker, counts: () => [claims, previews] };
}

test('one claimed tick returns a bounded sanitized research report, never an order', async () => {
  const f = fixture();
  const output = await f.worker.tick(1200000);
  assert.equal(output.status, 'RESEARCH_REPORT_READY');
  assert.equal(output.items.length, 1);
  assert.equal(output.executionAllowed, false);
  assert.equal(output.items[0].executionAllowed, false);
  assert.deepEqual(f.counts(), [1, 1]);
  assert.equal(typeof f.worker.run, 'undefined');
});

test('disabled gate stops before durable claim', async () => {
  const f = fixture({ enabled: () => false });
  assert.equal((await f.worker.tick(1200000)).status, 'DISABLED');
  assert.deepEqual(f.counts(), [0, 0]);
});

test('existing durable claim prevents duplicate work in same slot', async () => {
  const f = fixture();
  assert.equal((await f.worker.tick(1200000)).status, 'RESEARCH_REPORT_READY');
  assert.equal((await f.worker.tick(1200000)).status, 'THROTTLED');
  assert.deepEqual(f.counts(), [2, 1]);
  const unclaimed = fixture({ claimResult: false });
  assert.equal((await unclaimed.worker.tick(1200000)).status, 'THROTTLED');
  assert.deepEqual(unclaimed.counts(), [1, 0]);
});

test('invalid report and forged execution flag fail closed', async () => {
  for (const report of [
    () => ({ ...validReport(), executionAllowed: true }),
    () => ({ ...validReport(), returned: 11 }),
    () => ({ ...validReport(), items: [{ ...validReport().items[0], executionAllowed: true }] }),
    () => ({ ...validReport(), scanned: 21 }),
    () => ({ ...validReport(), items: [...validReport().items, ...validReport().items] }),
  ]) {
    const f = fixture({ report });
    assert.equal((await f.worker.tick(1200000)).status, 'PREVIEW_FAILED');
    assert.deepEqual(f.counts(), [1, 1]);
  }
});

test('preview failures and clock failures never retry', async () => {
  const error = fixture({ preview: () => { throw Error('NETWORK'); } });
  assert.equal((await error.worker.tick(1200000)).status, 'PREVIEW_FAILED');
  assert.deepEqual(error.counts(), [1, 1]);
  const invalidTime = fixture();
  assert.equal((await invalidTime.worker.tick('1200000')).status, 'INVALID_TICK');
  assert.deepEqual(invalidTime.counts(), [0, 0]);
});

test('concurrent ticks are rejected before a second durable claim', async () => {
  let release;
  const pending = new Promise(resolve => { release = resolve; });
  const f = fixture({ preview: async () => { await pending; return validReport(); } });
  const first = f.worker.tick(1200000);
  assert.equal((await f.worker.tick(1200000)).status, 'BUSY');
  release();
  assert.equal((await first).status, 'RESEARCH_REPORT_READY');
  assert.deepEqual(f.counts(), [1, 1]);
});
