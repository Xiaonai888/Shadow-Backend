import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeResearchAccountSnapshot } from './researchAccountSnapshot.mjs';
import { prepareResearchBatch } from './preparedResearchBatch.mjs';
import { createResearchScopePreloader } from './researchScopePreloader.mjs';
import { createPreparedQuoteBoundRuntime } from './preparedQuoteBoundRuntime.mjs';
import { MarketState } from '../market/marketState.mjs';
import { NOW, account, controls, protective, riskConfig, strategyConfig } from '../verification/decisionFixtures.mjs';

const id = '11111111-1111-4111-8111-111111111111';
const other = '22222222-2222-4222-8222-222222222222';
const marketConfig = { maxAgeMs: 15000, maxSpreadBps: 10, trendGapPercent: 0.1, highAtrPercent: 10 };
const symbol = 'BTCUSDT', interval = '5m';
function source(now = NOW) {
  return { accountId: id, controlsAt: now,
    account: { ...account, accountId: id, at: now },
    riskConfig: { ...riskConfig },
    batch: { symbols: [symbol], interval, controls: { ...controls },
      marketConfig: { ...marketConfig }, strategyConfig: { ...strategyConfig } },
    protectivePlans: [{ ...protective }] };
}
const prepare = (s = source()) => prepareResearchBatch({ expectedAccountId: id, source: s, nowMs: NOW });
const request = { symbol, interval, nowMs: NOW };
function packet(now = NOW, ask = '100.00') {
  const end = Math.floor(now / 300000) * 300000 - 1;
  const candles = Array.from({ length: 60 }, (_, i) => {
    const close = 100 - (59-i)*0.15 + (i%2 ? 0 : -0.45);
    const closeMs = end - (59-i)*300000;
    return { symbol, interval, closed: true, openMs: closeMs-300000+1, closeMs,
      open: (close-0.02).toFixed(4), high: (close+0.1).toFixed(4),
      low: (close-0.1).toFixed(4), close: close.toFixed(4), volume: i===59?'200':'100' };
  });
  return { symbol, interval, candles, quote: { symbol, bid: '99.99', ask, eventMs: now-10 },
    researchOnly: true, executionAllowed: false };
}
function runtime(options = {}) {
  return createPreparedQuoteBoundRuntime({ accountId:id, enabled:()=>true, clock:()=>NOW,
    readScope:async()=>source(), dataFor:{async load(){return packet();}},
    marketFor: config=>new MarketState(config), ...options });
}

test('requires explicit exact account-wide capital and same account', () => {
  const a = source().account;
  assert.equal(normalizeResearchAccountSnapshot({accountId:id,account:a,nowMs:NOW}).equity,'1000');
  for (const patch of [{accountId:other},{at:NOW-15001},{equity:undefined},
    {available:'1001'},{dailyLoss:'-1'},{openPositions:1.5},{exposure:1}]) {
    assert.throws(()=>normalizeResearchAccountSnapshot({accountId:id,account:{...a,...patch},nowMs:NOW}));
  }
});

test('one prepared observation supplies immutable account-scoped decisions', () => {
  const s = source();
  s.batch.symbols.push('ETHUSDT');
  s.protectivePlans.push({...protective,symbol:'ETHUSDT'});
  const p = prepare(s);
  assert.equal(p.decisionScopeFor(request).account.accountId,id);
  const eth = p.decisionScopeFor({...request,symbol:'ETHUSDT'});
  assert.equal(eth.account.equity,'1000');
  assert.equal(eth.account.symbol,'ETHUSDT');
  assert.ok(Object.isFrozen(eth.protective)&&Object.isFrozen(p.batch.symbols));
  s.account.equity='5'; s.batch.controls.manualStop=true; s.protectivePlans[0].entryPrice='1';
  assert.equal(p.decisionScopeFor(request).account.equity,'1000');
  assert.equal(p.decisionScopeFor(request).protective.entryPrice,'100');
  assert.equal(p.decisionScopeFor({...request,symbol:'SOLUSDT'}),null);
  assert.equal(p.decisionScopeFor({...request,interval:'1h'}),null);
  assert.equal(p.decisionScopeFor({...request,nowMs:NOW+15001}),null);
});

test('rejects incomplete plan scope, stale controls, bad policy and account switch',()=>{
  for(const patch of [
    s=>s.accountId=other,
    s=>s.controlsAt=NOW-15001,
    s=>s.batch.controls.accountSwitchPending=true,
    s=>s.batch.symbols.push('ETHUSDT'),
    s=>s.protectivePlans.push({...protective}),
    s=>s.protectivePlans[0].stopPrice='101',
    s=>s.riskConfig.maxLossFraction=undefined,
    s=>s.batch.marketConfig.maxAgeMs=15001,
    s=>s.batch.strategyConfig.maxRsi=101,
  ]) {const s=source();patch(s);assert.throws(()=>prepare(s));}
});

test('preloader clears on expiration or stop and reuses no previous data',async()=>{
  let now=NOW, on=true, reads=0;
  const preload=createResearchScopePreloader({accountId:id,enabled:()=>on,clock:()=>now,
    readScope:async()=>{reads++;return source(now);}});
  assert.equal(preload.scopeFor(),null);
  assert.equal(await preload.load(),true);
  assert.equal(await preload.load(),false);
  assert.equal(preload.decisionScopeFor(request).account.accountId,id);
  now+=15001;
  assert.equal(preload.decisionScopeFor({...request,nowMs:now}),null);
  assert.equal(await preload.load(),true);
  on=false;
  assert.equal(preload.scopeFor(),null);
  on=true;
  assert.equal(preload.scopeFor(),null);
  assert.equal(reads,2);
});

test('invalidates pending preload on clear and rejects stale provider result',async()=>{
  let resolve, now=NOW;
  const preload=createResearchScopePreloader({accountId:id,enabled:()=>true,clock:()=>now,
    readScope:()=>new Promise(r=>{resolve=r;})});
  const pending=preload.load();
  assert.equal(await preload.load(),false);
  preload.clear();resolve(source());
  assert.equal(await pending,false);
  const next=preload.load();now+=15001;resolve(source(NOW));
  assert.equal(await next,false);
  assert.equal(preload.scopeFor(),null);
});

test('actual scanner, quote-bound adapter and batch report run through one preloaded scope',async()=>{
  let reads=0, loads=0, now=NOW;
  const r=runtime({clock:()=>now,readScope:async({accountId})=>{
    assert.equal(accountId,id);reads++;return source(now);
  },dataFor:{async load(){loads++;return packet(now);}}});
  const result=await r.preview();
  assert.equal(result.status,'RESEARCH_REPORT_READY');
  assert.equal(result.items[0].status,'RESEARCH_CANDIDATE');
  assert.equal(result.executionAllowed,false);
  assert.equal((await r.preview()).status,'THROTTLED');
  assert.equal(reads,1);assert.equal(loads,1);
  now+=300000;
  assert.equal((await r.preview()).status,'RESEARCH_REPORT_READY');
  assert.equal(reads,2);assert.equal(loads,2);
});

test('default disabled prevents reads; wrong account prevents market calls',async()=>{
  let reads=0,loads=0;
  const r=runtime({enabled:undefined,readScope:async()=>{reads++;return source();}});
  assert.equal((await r.preview()).status,'DISABLED');assert.equal(reads,0);
  const wrong=runtime({readScope:async()=>({...source(),accountId:other}),
    dataFor:{async load(){loads++;return packet();}}});
  assert.equal((await wrong.preview()).status,'ACCOUNT_SCOPE_UNAVAILABLE');assert.equal(loads,0);
  assert.equal((await wrong.preview()).status,'THROTTLED');
});

test('concurrent scan is busy, stop while provider waits prevents market IO',async()=>{
  let resolve,on=true,loads=0;
  const r=runtime({enabled:()=>on,readScope:()=>new Promise(x=>{resolve=x;}),
    dataFor:{async load(){loads++;return packet();}}});
  const pending=r.preview();
  assert.equal((await r.preview()).status,'BUSY');
  on=false;resolve(source());
  assert.equal((await pending).status,'DISABLED');assert.equal(loads,0);
});

test('expired observation during market IO cannot produce a candidate',async()=>{
  let now=NOW;
  const r=runtime({clock:()=>now,dataFor:{async load(){now+=15001;return packet(now);}}});
  const result=await r.preview();
  assert.equal(result.executionAllowed,false);
  assert.notEqual(result.status,'RESEARCH_REPORT_READY');
});

test('moved ask does not silently change protective plan',async()=>{
  const r=runtime({dataFor:{async load(){return packet(NOW,'100.01');}}});
  const result=await r.preview();
  assert.equal(result.status,'RESEARCH_REPORT_READY');
  assert.equal(result.items[0].status,'WAIT');
});
