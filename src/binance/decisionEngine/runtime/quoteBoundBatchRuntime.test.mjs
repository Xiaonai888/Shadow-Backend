import test from 'node:test';
import assert from 'node:assert/strict';
import { createQuoteBoundBatchRuntime } from './quoteBoundBatchRuntime.mjs';
import { MarketState } from '../market/marketState.mjs';
import { NOW, account, controls, protective, riskConfig, strategyConfig } from '../verification/decisionFixtures.mjs';

const symbol = 'BTCUSDT', interval = '5m', step = 300000;
const accountId = '11111111-1111-4111-8111-111111111111';
const marketConfig = { maxAgeMs: 15000, maxSpreadBps: 10, trendGapPercent: 0.1, highAtrPercent: 10 };
const scope = () => ({ symbols: [symbol], interval, controls: { ...controls }, marketConfig, strategyConfig });
const decisionScope = () => ({ accountId, account: { ...account, accountId },
  controls: { ...controls }, protective: { ...protective }, riskConfig: { ...riskConfig } });
const response = value => ({ ok: true, json: async () => value });
function rows(end = NOW - 1) {
  return Array.from({ length: 60 }, (_, i) => {
    const close = 100 - (59 - i) * 0.15 + (i % 2 ? 0 : -0.45);
    const closeMs = end - (59 - i) * step;
    return [closeMs - step + 1, (close - 0.02).toFixed(4), (close + 0.1).toFixed(4),
      (close - 0.1).toFixed(4), close.toFixed(4), i === 59 ? '200' : '100', closeMs];
  });
}
function fixture(override = {}) {
  const requests = [];
  let reads = 0;
  const runtime = createQuoteBoundBatchRuntime({
    scopeFor: scope, decisionScopeFor: args => { reads++; assert.equal(args.quote.ask, '100.00'); return decisionScope(); },
    clock: () => NOW, enabled: () => true,
    fetcher: async (url, options) => {
      const u = new URL(url);
      requests.push(u);
      assert.equal(u.origin, 'https://testnet.binance.vision');
      assert.equal(options.method, 'GET');
      assert.equal(options.redirect, 'error');
      assert.ok(options.signal instanceof AbortSignal);
      assert.equal(u.searchParams.get('symbol'), symbol);
      if (u.pathname === '/api/v3/klines') {
        assert.equal(u.searchParams.get('interval'), interval);
        assert.equal(u.searchParams.get('limit'), '300');
        assert.equal(u.searchParams.get('endTime'), String(NOW - 1));
        return response(rows());
      }
      assert.equal(u.pathname, '/api/v3/ticker/bookTicker');
      return response({ symbol, bidPrice: '99.99', askPrice: '100.00' });
    }, ...override,
  });
  return { runtime, requests, reads: () => reads };
}

test('concrete HTTP adapter, real MarketState and existing decision pipeline compose end to end', async () => {
  const f = fixture();
  const report = await f.runtime.preview();
  assert.deepEqual(report, { status: 'RESEARCH_REPORT_READY', researchOnly: true, executionAllowed: false,
    scanned: 1, returned: 1, omitted: 0, items: [{ symbol, status: 'RESEARCH_CANDIDATE',
      researchOnly: true, executionAllowed: false }] });
  assert.equal(f.requests.length, 2);
  assert.equal(f.reads(), 1);
  assert.ok(Object.isFrozen(report) && Object.isFrozen(report.items));
  assert.deepEqual(Object.keys(f.runtime), ['preview']);
  assert.equal((await f.runtime.preview()).status, 'THROTTLED');
  assert.equal(f.requests.length, 2);
});

test('default off and invalid controls or oversized batch never touch network', async () => {
  const f = fixture({ enabled: undefined });
  assert.equal((await f.runtime.preview()).status, 'DISABLED');
  assert.equal(f.requests.length, 0);
  for (const invalid of [
    { ...scope(), controls: { ...controls, manualStop: true } },
    { ...scope(), symbols: Array.from({ length: 11 }, (_, i) => `COIN${i}USDT`) },
    { ...scope(), interval: '1m' },
  ]) {
    const blocked = fixture({ scopeFor: () => invalid });
    assert.equal((await blocked.runtime.preview()).status, 'PREVIEW_UNAVAILABLE');
    assert.equal(blocked.requests.length, 0);
  }
});

test('mid-read stop blocks second GET, candidate and new preview; concurrent run is busy', async () => {
  let enabled = true, calls = 0, release, entered;
  const pending = new Promise(resolve => { release = resolve; });
  const started = new Promise(resolve => { entered = resolve; });
  const f = fixture({ enabled: () => enabled,
    fetcher: async () => { calls++; entered(); await pending; return response(rows()); } });
  const first = f.runtime.preview();
  await started;
  assert.equal((await f.runtime.preview()).status, 'BUSY');
  enabled = false;
  release();
  assert.equal((await first).status, 'DISABLED');
  assert.equal(calls, 1);
  assert.equal(f.reads(), 0);
  assert.equal((await f.runtime.preview()).status, 'DISABLED');
});

test('stop during candle JSON decoding prevents quote GET', async () => {
  let enabled = true, calls = 0;
  const f = fixture({ enabled: () => enabled, fetcher: async () => {
    calls++; return { ok: true, json: async () => { enabled = false; return rows(); } };
  } });
  assert.equal((await f.runtime.preview()).status, 'DISABLED');
  assert.equal(calls, 1);
  assert.equal(f.reads(), 0);
});

test('invalid latest candle, crossed quote and HTTP error fail closed without retries', async () => {
  for (const kind of ['stale', 'crossed', 'http']) {
    let calls = 0;
    const f = fixture({ fetcher: async url => {
      calls++;
      if (kind === 'http') return { ok: false };
      if (url.includes('/klines')) return response(rows(kind === 'stale' ? NOW - step - 1 : NOW - 1));
      return response({ symbol, bidPrice: '101', askPrice: '100' });
    } });
    const r = await f.runtime.preview();
    assert.equal(r.items[0].status, 'MARKET_UNAVAILABLE', kind);
    assert.equal(r.executionAllowed, false);
    assert.equal(calls, kind === 'crossed' ? 2 : 1);
    assert.equal(f.reads(), 0);
  }
});

test('existing injected pair remains supported; partial custom pair is refused', async () => {
  const base = { scopeFor: scope, decisionScopeFor: decisionScope, enabled: () => true, clock: () => NOW };
  assert.throws(() => createQuoteBoundBatchRuntime({ ...base, marketFor: c => new MarketState(c) }), /INVALID_RESEARCH_ASSEMBLY/);
  assert.throws(() => createQuoteBoundBatchRuntime({ ...base, dataFor: { load() {} } }), /INVALID_RESEARCH_ASSEMBLY/);
  const runtime = createQuoteBoundBatchRuntime({ ...base,
    marketFor: c => new MarketState(c), dataFor: { async load() { throw Error('offline'); } },
    fetcher: () => assert.fail('custom pair must not call default network') });
  assert.equal((await runtime.preview()).items[0].status, 'MARKET_UNAVAILABLE');
});
