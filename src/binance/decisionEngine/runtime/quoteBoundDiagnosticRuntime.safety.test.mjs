import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuoteBoundDiagnosticRuntime } from './quoteBoundDiagnosticRuntime.mjs';
import { fixture, candleRows, response, step } from './quoteBoundDiagnosticFixtures.mjs';

test('default off and throwing switch remain fail-closed without network', async () => {
  for (const enabled of [undefined, () => { throw Error('private'); }, () => 'true']) {
    const f = fixture({ enabled });
    assert.equal((await f.runtime.preview()).status, 'DISABLED');
    assert.deepEqual(f.runtime.diagnostics().items, []);
    assert.equal(f.requests.length, 0);
  }
  assert.throws(() => createQuoteBoundDiagnosticRuntime({}), /INVALID_DIAGNOSTIC_RUNTIME/);
  assert.throws(() => fixture({ fetcher: undefined, clock: null }), /INVALID_DIAGNOSTIC_RUNTIME/);
});

test('pending HTTP read is exclusive, no partial diagnostic and stop blocks next GET', async () => {
  let release, entered;
  const pending = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const f = fixture({ fetcher: async () => { entered(); await pending; return response(candleRows()); } });
  const preview = f.runtime.preview();
  await started;
  assert.equal(f.runtime.diagnostics().status, 'BUSY');
  assert.deepEqual(f.runtime.diagnostics().items, []);
  assert.equal((await f.runtime.preview()).status, 'BUSY');
  f.setEnabled(false);
  release();
  assert.equal((await preview).status, 'DISABLED');
  assert.deepEqual(f.runtime.diagnostics().items, []);
  assert.equal(f.requests.length, 1);
  assert.equal(f.reads(), 0);
});

test('stop during candle decoding prevents quote GET and does not publish stale data', async () => {
  const f = fixture({ fetcher: async () => ({ status: 200, ok: true, json: async () => {
    f.setEnabled(false);
    return candleRows();
  } }) });
  assert.equal((await f.runtime.preview()).status, 'DISABLED');
  assert.equal(f.requests.length, 1);
  assert.equal(f.reads(), 0);
  assert.equal(f.runtime.diagnostics().status, 'DISABLED');
  assert.deepEqual(f.runtime.diagnostics().items, []);
});

test('cooldown survives every diagnostic snapshot and disabled state', async () => {
  const f = fixture();
  await f.runtime.preview();
  assert.equal(f.runtime.diagnostics().items.length, 1);
  f.setEnabled(false);
  assert.equal(f.runtime.diagnostics().status, 'DISABLED');
  f.setEnabled(true);
  assert.equal((await f.runtime.preview()).status, 'THROTTLED');
  assert.equal(f.runtime.diagnostics().status, 'THROTTLED');
  assert.deepEqual(f.runtime.diagnostics().items, []);
  assert.equal(f.requests.length, 2);
  f.advance(step);
  assert.equal((await f.runtime.preview()).status, 'RESEARCH_REPORT_READY');
  assert.equal(f.requests.length, 4);
});
