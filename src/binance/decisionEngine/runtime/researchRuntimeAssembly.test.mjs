import test from 'node:test';
import assert from 'node:assert/strict';
import { createResearchRuntimeAssembly } from './researchRuntimeAssembly.mjs';

const controls = () => ({ mode: 'SPOT_DEMO', manualStop: false, entriesPaused: false, pendingOrder: false, accountSwitchPending: false });
const scope = () => ({ symbols: ['BTCUSDT'], interval: '5m', marketConfig: { maxAgeMs: 15000 }, strategyConfig: { version: 'test' }, controls: controls() });
function setup({ enabled = () => true, scopeFor = scope, researchFor } = {}) {
  const calls = { load: 0, market: 0, research: 0, disconnect: 0 };
  const marketFor = () => { calls.market++; return { connect: () => 1, candle() {}, quote() {}, disconnect() { calls.disconnect++; } }; };
  const dataFor = { async load({ symbol, interval }) { calls.load++; return {
    symbol, interval, researchOnly: true, executionAllowed: false,
    candles: Array.from({ length: 50 }, () => ({})),
    quote: { symbol, eventMs: 900000, bid: '1', ask: '2' },
  }; } };
  const runtime = createResearchRuntimeAssembly({ dataFor, marketFor,
    researchFor: input => { calls.research++; return researchFor ? researchFor(input) : {
      symbol: input.symbol, interval: input.interval, candidate: null,
      researchOnly: true, executionAllowed: false,
    }; }, enabled, scopeFor, clock: () => 900000 });
  return { runtime, calls };
}

test('existing market scanner and preview bridge compose without ordering authority', async () => {
  const { runtime, calls } = setup();
  const report = await runtime.preview();
  assert.deepEqual([report.status, report.scanned, report.returned, report.executionAllowed], ['RESEARCH_REPORT_READY', 1, 1, false]);
  assert.equal(report.items[0].status, 'WAIT');
  assert.deepEqual(calls, { load: 1, market: 1, research: 1, disconnect: 1 });
  assert.equal(typeof runtime.run, 'undefined');
});

test('disabled and manual stop do not initiate any market read', async () => {
  const disabled = setup({ enabled: () => false });
  assert.equal((await disabled.runtime.preview()).status, 'DISABLED');
  assert.equal(disabled.calls.load, 0);
  const stopped = setup({ scopeFor: () => ({ ...scope(), controls: { ...controls(), manualStop: true } }) });
  assert.equal((await stopped.runtime.preview()).status, 'PREVIEW_SCOPE_BLOCKED');
  assert.equal(stopped.calls.load, 0);
});

test('candidate from existing research adapter remains report-only and not executable', async () => {
  const { runtime } = setup({ researchFor: ({symbol,interval}) => ({symbol,interval,
    researchOnly: true, executionAllowed: false, candidate: 'BUY_CANDIDATE',
    candleCloseMs: 899999, strategyId: 'RESEARCH_TEST' }) });
  const report = await runtime.preview();
  assert.equal(report.items[0].status, 'RESEARCH_CANDIDATE');
  assert.equal(report.items[0].executionAllowed, false);
  assert.equal(report.executionAllowed, false);
});

test('invalid dependencies and executable forged research response fail closed', async () => {
  assert.throws(() => createResearchRuntimeAssembly({}), /INVALID_RESEARCH_ASSEMBLY/);
  const { runtime } = setup({ researchFor: ({symbol,interval}) => ({symbol,interval,
    researchOnly: false, executionAllowed: true, candidate: 'BUY_CANDIDATE',
    candleCloseMs: 899999, strategyId: 'BAD' }) });
  const report = await runtime.preview();
  assert.equal(report.status, 'RESEARCH_REPORT_READY');
  assert.equal(report.items[0].status, 'MARKET_UNAVAILABLE');
  assert.equal(report.executionAllowed, false);
});

test('stop while awaiting market fetch is preserved as STOPPED in final preview report',async()=>{
  let running=true,release;
  const pending=new Promise(resolve=>{release=resolve;});
  let candleCalls=0,researchCalls=0,disconnects=0;
  const runtime=createResearchRuntimeAssembly({
    dataFor:{async load({symbol,interval}){await pending;return {symbol,interval,researchOnly:true,executionAllowed:false,candles:Array.from({length:50},()=>({})),quote:{symbol,eventMs:900000,bid:'1',ask:'2'}};}},
    marketFor:()=>({connect:()=>1,candle(){candleCalls++;},quote(){},disconnect(){disconnects++;}}),
    researchFor:()=>{researchCalls++;throw Error('MUST_NOT_RESEARCH');},
    scopeFor:scope,enabled:()=>running,clock:()=>900000,
  });
  const preview=runtime.preview();
  // Let bridge's async scope resolution and scanner's pending read begin.
  await Promise.resolve();
  await Promise.resolve();
  running=false;release();
  const r=await preview;
  assert.equal(r.status,'RESEARCH_REPORT_READY');
  assert.equal(r.items[0].status,'STOPPED');
  assert.equal(r.executionAllowed,false);
  assert.deepEqual([candleCalls,researchCalls,disconnects],[0,0,1]);
});
