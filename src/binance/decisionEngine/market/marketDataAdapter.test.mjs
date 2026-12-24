import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeClosedCandles } from './closedCandleLoader.mjs';
import { createMarketDataAdapter } from './marketDataAdapter.mjs';

const STEP = 300000;
const NOW = 1800000000000;
const symbol = 'BTCUSDT';
const end = Math.floor(NOW / STEP) * STEP - 1;
function rows(count = 50) {
  const first = end - count * STEP + 1;
  return Array.from({ length: count }, (_, index) => {
    const open = first + index * STEP;
    return [open, '100', '101', '99', '100', '2.0', open + STEP - 1, '0', 1, '0', '0', '0'];
  });
}

const response = value => ({ ok: true, json: async () => value });

test('normalizer rejects missing, forming, duplicate, gapped, and non-closed candles', () => {
  const source = rows();
  assert.equal(normalizeClosedCandles({raw:source,symbol,interval:'5m',nowMs:NOW,limit:50}).length, 50);
  const broken = [...source];
  broken[10] = [...broken[10]]; broken[10][0] += STEP;
  assert.throws(() => normalizeClosedCandles({raw:broken,symbol,interval:'5m',nowMs:NOW,limit:50}));
  assert.throws(() => normalizeClosedCandles({raw:source.slice(0,49),symbol,interval:'5m',nowMs:NOW,limit:50}));
  const forming = [...source]; forming[49] = [...forming[49]]; forming[49][6] = NOW + STEP - 1;
  assert.throws(() => normalizeClosedCandles({raw:forming,symbol,interval:'5m',nowMs:NOW,limit:50}));
  const badPrice = [...source]; badPrice[1] = [...badPrice[1]]; badPrice[1][2] = '98';
  assert.throws(() => normalizeClosedCandles({raw:badPrice,symbol,interval:'5m',nowMs:NOW,limit:50}));
});

test('testnet adapter uses exactly two GET calls with capped limit and last closed candle endTime', async () => {
  const called = [];
  const fetcher = async (url,options) => {
    const u = new URL(url);
    called.push(u);
    assert.equal(u.origin, 'https://testnet.binance.vision');
    assert.equal(options.method, 'GET');
    assert.equal(options.redirect, 'error');
    if (u.pathname.endsWith('/klines')) {
      assert.equal(u.searchParams.get('endTime'), String(end));
      assert.equal(u.searchParams.get('limit'), '50');
      return response(rows());
    }
    return response({ symbol, bidPrice: '100', askPrice: '101' });
  };
  const adapter = createMarketDataAdapter({fetcher,clock:()=>NOW});
  const result = await adapter.load({symbol,interval:'5m',limit:50});
  assert.equal(called.length,2);
  assert.equal(result.candles.length,50);
  assert.equal(result.candles.at(-1).closeMs,end);
  assert.equal(result.quote.eventMs,NOW);
  assert.equal(result.executionAllowed,false);
  assert.equal(result.researchOnly,true);
});

test('rejects invalid scope without fetching and unsupported interval', async () => {
  let calls=0;
  const adapter=createMarketDataAdapter({fetcher:async()=>{calls++;return response([]);},clock:()=>NOW});
  await assert.rejects(adapter.load({symbol:'DOGEUSD',interval:'5m'}));
  await assert.rejects(adapter.load({symbol,interval:'1m'}));
  await assert.rejects(adapter.load({symbol,interval:'5m',limit:301}));
  assert.equal(calls,0);
});

test('rejects crossed quote, HTTP errors, and mid-request candle boundary change', async () => {
  const crossed=createMarketDataAdapter({fetcher:async url => response(url.includes('klines')?rows():{symbol,bidPrice:'102',askPrice:'101'}),clock:()=>NOW});
  await assert.rejects(crossed.load({symbol,interval:'5m',limit:50}));
  const failing=createMarketDataAdapter({fetcher:async()=>({ok:false}),clock:()=>NOW});
  await assert.rejects(failing.load({symbol,interval:'5m',limit:50}));
  const clocks=[NOW,NOW+STEP];
  const crossedBoundary=createMarketDataAdapter({fetcher:async()=>response(rows()),clock:()=>clocks.shift()??NOW+STEP});
  await assert.rejects(crossedBoundary.load({symbol,interval:'5m',limit:50}));
});
