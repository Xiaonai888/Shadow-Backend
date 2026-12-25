import test from 'node:test';
import assert from 'node:assert/strict';
import {createMarketProbeTransport} from './marketProbeTransport.mjs';
const url='https://testnet.binance.vision/api/v3/klines?symbol=BTCUSDT';
const opts={method:'GET',redirect:'error'};
test('451 is blocked, never retried',async()=>{let calls=0;const t=createMarketProbeTransport({fetcher:async()=>{calls++;return {status:451};}});await t.fetch(url,opts);await assert.rejects(t.fetch(url,opts));assert.equal(calls,1);assert.equal(t.snapshot().status,'ACCESS_BLOCKED');assert.equal(t.snapshot().executionAllowed,false);});
test('rejects non-testnet and caps requests',async()=>{const t=createMarketProbeTransport({fetcher:async()=>({status:200})});await assert.rejects(t.fetch('https://api.binance.com/api/v3/klines',opts));await t.fetch(url,opts);await t.fetch(url,opts);await assert.rejects(t.fetch(url,opts));assert.equal(t.snapshot().requests,2);});
test('network errors are sanitized',async()=>{const t=createMarketProbeTransport({fetcher:async()=>{throw Error('secret');}});await assert.rejects(t.fetch(url,opts),/MARKET_NETWORK_UNAVAILABLE/);assert.equal(t.snapshot().status,'NETWORK_UNAVAILABLE');});
