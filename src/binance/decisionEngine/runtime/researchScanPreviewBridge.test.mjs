import test from 'node:test';
import assert from 'node:assert/strict';
import { createResearchScanPreviewBridge } from './researchScanPreviewBridge.mjs';
const scope = () => ({ symbols: ['BTCUSDT'], interval: '5m', marketConfig: { maxAgeMs: 15000 }, strategyConfig: { version: 'test' }, controls: { mode: 'SPOT_DEMO', manualStop: false, entriesPaused: false, pendingOrder: false, accountSwitchPending: false } });
const make = ({ enabled = () => true, scopeFor = scope, scan } = {}) => {
  let calls = 0;
  const scanner = { scan: async args => { calls++; return scan ? scan(args) : { status: 'SCAN_COMPLETE', scanned: 1, items: [{ status: 'WAIT', symbol: 'BTCUSDT', researchOnly: true, executionAllowed: false }], researchOnly: true, executionAllowed: false }; } };
  return { bridge: createResearchScanPreviewBridge({ scanner, scopeFor, enabled }), calls: () => calls };
};
test('trusted scope connects existing scanner and yields bounded research report', async () => {
  const f = make();
  const v = await f.bridge.preview();
  assert.equal(v.status, 'RESEARCH_REPORT_READY');
  assert.equal(v.scanned, 1);
  assert.equal(v.executionAllowed, false);
  assert.equal(f.calls(), 1);
});
test('disabled gate prevents scope lookup and scanner call', async () => {
  let looked = false;
  const f = make({ enabled: () => false, scopeFor: () => { looked = true; return scope(); } });
  assert.equal((await f.bridge.preview()).status, 'DISABLED');
  assert.equal(f.calls(), 0);
  assert.equal(looked, false);
});
test('manual stop, duplicate symbols and invalid config prevent scanner call', async () => {
  for (const changed of [
    { controls: { ...scope().controls, manualStop: true } },
    { symbols: ['BTCUSDT', 'BTCUSDT'] },
    { interval: '1m' },
    { strategyConfig: null },
  ]) {
    const f = make({ scopeFor: () => ({ ...scope(), ...changed }) });
    assert.equal((await f.bridge.preview()).status, 'PREVIEW_SCOPE_BLOCKED');
    assert.equal(f.calls(), 0);
  }
});
test('post-lookup stop blocks network call', async () => {
  let reads = 0;
  const f = make({ enabled: () => ++reads === 1, scopeFor: scope });
  assert.equal((await f.bridge.preview()).status, 'DISABLED');
  assert.equal(f.calls(), 0);
});
test('errors in scope or scanner fail closed, no retry', async () => {
  let count = 0;
  const f = make({ scan: () => { count++; throw Error('TESTNET_DOWN'); } });
  assert.equal((await f.bridge.preview()).status, 'PREVIEW_UNAVAILABLE');
  assert.equal(count, 1);
  const g = make({ scopeFor: () => { throw Error('STORE_DOWN'); } });
  assert.equal((await g.bridge.preview()).status, 'PREVIEW_UNAVAILABLE');
  assert.equal(g.calls(), 0);
});
test('scanner returning executable or forged result is rejected', async () => {
  const f = make({ scan: () => ({ status: 'SCAN_COMPLETE', scanned: 1, items: [{ status: 'WAIT', symbol: 'BTCUSDT', researchOnly: true, executionAllowed: true }], researchOnly: true, executionAllowed: false }) });
  assert.equal((await f.bridge.preview()).status, 'INVALID_SCAN_RESULT');
});
