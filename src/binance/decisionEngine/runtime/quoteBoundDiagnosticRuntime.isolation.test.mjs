import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, symbol, step, response } from './quoteBoundDiagnosticFixtures.mjs';

test('snapshots are immutable and contain only allowlisted diagnostic fields', async () => {
  const f = fixture();
  await f.runtime.preview();
  const snapshot = f.runtime.diagnostics();
  assert.ok(Object.isFrozen(snapshot));
  assert.ok(Object.isFrozen(snapshot.items));
  assert.ok(Object.isFrozen(snapshot.items[0]));
  assert.deepEqual(Object.keys(snapshot.items[0]).sort(), ['requests', 'status', 'symbol']);
  assert.throws(() => { snapshot.items[0].status = 'ALTERED'; }, TypeError);
  assert.equal(f.runtime.diagnostics().items[0].status, 'MARKET_DATA_VALID');
  assert.deepEqual(Object.keys(f.runtime).sort(), ['diagnostics', 'preview']);
});

test('completed new scope replaces rather than appends prior diagnostics', async () => {
  const f = fixture();
  await f.runtime.preview();
  const original = f.runtime.diagnostics();
  f.advance(step);
  f.setSymbols(['ETHUSDT']);
  assert.equal((await f.runtime.preview()).status, 'RESEARCH_REPORT_READY');
  assert.deepEqual(f.runtime.diagnostics().items, [{ symbol: 'ETHUSDT', status: 'MARKET_DATA_VALID', requests: 2 }]);
  assert.equal(original.items[0].symbol, symbol);
  assert.equal(f.requests.length, 4);
});

test('oversized or invalid subsequent scope clears prior diagnostics without network', async () => {
  const f = fixture();
  await f.runtime.preview();
  f.advance(step);
  for (const invalid of [Array.from({ length: 11 }, (_, i) => `COIN${i}USDT`), [symbol, symbol], ['USDTUSDT']]) {
    f.setSymbols(invalid);
    assert.equal((await f.runtime.preview()).status, 'PREVIEW_UNAVAILABLE');
    assert.deepEqual(f.runtime.diagnostics().items, []);
    assert.equal(f.runtime.diagnostics().status, 'PREVIEW_UNAVAILABLE');
    assert.equal(f.requests.length, 2);
  }
});

test('separate runtime instances retain only their own results', async () => {
  const a = fixture(), b = fixture({ fetcher: async () => response({ secret: 'not exposed' }, 451) });
  b.setSymbols(['ETHUSDT']);
  await Promise.all([a.runtime.preview(), b.runtime.preview()]);
  assert.deepEqual(a.runtime.diagnostics().items, [{ symbol, status: 'MARKET_DATA_VALID', requests: 2 }]);
  assert.deepEqual(b.runtime.diagnostics().items, [{ symbol: 'ETHUSDT', status: 'ACCESS_BLOCKED', requests: 1 }]);
  assert.equal(JSON.stringify(b.runtime.diagnostics()).includes('secret'), false);
});
