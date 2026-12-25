import test from 'node:test';
import assert from 'node:assert/strict';
import { fixture, symbol, interval, response, candleRows, step } from './quoteBoundDiagnosticFixtures.mjs';

test('real quote-bound pipeline and diagnostics share exactly two permitted GETs', async () => {
  const f = fixture();
  assert.equal(f.runtime.diagnostics().status, 'NOT_RUN');
  const report = await f.runtime.preview();
  assert.deepEqual(report, { status: 'RESEARCH_REPORT_READY', researchOnly: true, executionAllowed: false,
    scanned: 1, returned: 1, omitted: 0, items: [{ symbol, status: 'RESEARCH_CANDIDATE',
      researchOnly: true, executionAllowed: false }] });
  assert.deepEqual(f.runtime.diagnostics(), { status: 'DIAGNOSTICS_READY', researchOnly: true,
    executionAllowed: false, items: [{ symbol, status: 'MARKET_DATA_VALID', requests: 2 }] });
  assert.equal(f.reads(), 1);
  assert.deepEqual(f.requests.map(r => r.url.pathname), ['/api/v3/klines', '/api/v3/ticker/bookTicker']);
  for (const { url, options } of f.requests) {
    assert.equal(url.origin, 'https://testnet.binance.vision');
    assert.equal(url.searchParams.get('symbol'), symbol);
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    assert.ok(options.signal instanceof AbortSignal);
  }
  assert.equal(f.requests[0].url.searchParams.get('interval'), interval);
});

test('HTTP errors and network failure are classified without retries or decision calls', async () => {
  for (const [code, status] of [[451, 'ACCESS_BLOCKED'], [403, 'ACCESS_BLOCKED'],
    [429, 'RATE_LIMITED'], [418, 'RATE_LIMITED'], [503, 'UPSTREAM_UNAVAILABLE'],
    [404, 'HTTP_REJECTED'], [null, 'NETWORK_UNAVAILABLE']]) {
    const f = fixture({ fetcher: async () => {
      if (code === null) throw Error('private upstream details');
      return response({ secret: 'not exposed' }, code);
    } });
    assert.equal((await f.runtime.preview()).items[0].status, 'MARKET_UNAVAILABLE');
    assert.deepEqual(f.runtime.diagnostics().items, [{ symbol, status, requests: 1 }]);
    assert.equal(f.requests.length, 1);
    assert.equal(f.reads(), 0);
  }
});

test('malformed/stale candles and crossed quote are correctly distinguished from HTTP failure', async () => {
  for (const kind of ['malformed', 'stale', 'crossed']) {
    const f = fixture({ fetcher: async url => {
      if (url.includes('/klines')) return response(kind === 'malformed' ? {} :
        kind === 'stale' ? candleRows(1800000000000 - step - 1) : candleRows());
      return response({ symbol, bidPrice: '101', askPrice: '100' });
    } });
    assert.equal((await f.runtime.preview()).items[0].status, 'MARKET_UNAVAILABLE');
    const count = kind === 'crossed' ? 2 : 1;
    assert.deepEqual(f.runtime.diagnostics().items, [{ symbol, status: 'INVALID_MARKET_DATA', requests: count }]);
    assert.equal(f.requests.length, count);
    assert.equal(f.reads(), 0);
  }
});

test('one failed symbol does not repeat reads or contaminate the next symbol', async () => {
  const f = fixture({ fetcher: async url => {
    const u = new URL(url);
    const s = u.searchParams.get('symbol');
    if (s === 'ETHUSDT') return response({}, 429);
    return u.pathname.endsWith('/klines') ? response(candleRows()) :
      response({ symbol: s, bidPrice: '99.99', askPrice: '100.00' });
  } });
  f.setSymbols(['ETHUSDT', symbol]);
  const report = await f.runtime.preview();
  assert.deepEqual(report.items.map(i => i.status), ['MARKET_UNAVAILABLE', 'RESEARCH_CANDIDATE']);
  assert.deepEqual(f.runtime.diagnostics().items, [
    { symbol: 'ETHUSDT', status: 'RATE_LIMITED', requests: 1 },
    { symbol, status: 'MARKET_DATA_VALID', requests: 2 },
  ]);
  assert.equal(f.requests.length, 3);
  assert.equal(f.reads(), 1);
});

test('second GET failure reports both attempts and never calls the decision provider', async () => {
  const f = fixture({ fetcher: async url => url.includes('/klines')
    ? response(candleRows()) : response({ private: 'rate limit payload' }, 429) });
  assert.equal((await f.runtime.preview()).items[0].status, 'MARKET_UNAVAILABLE');
  assert.deepEqual(f.runtime.diagnostics().items, [{ symbol, status: 'RATE_LIMITED', requests: 2 }]);
  assert.equal(f.requests.length, 2);
  assert.equal(f.reads(), 0);
});
