import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoTradingRuntime} from './demoTradingRuntime.mjs';

const id = '12345678-1234-1234-1234-123456789abc';
const intent = {accountId:id, decisionId:'decision-1', symbol:'BTCUSDT', side:'BUY', quantity:'0.001'};
const NOW = 1_800_000_000_000;

function setup(overrides={}) {
  const events=[];
  let allowed = true;
  const deps = {
    enabled:()=>allowed,
    executionEnabled:()=>allowed,
    clock:()=>NOW,
    policyFor:async()=>({enabled:true,symbols:['BTCUSDT'],maxOrderQuote:'60',maxExposureQuote:'100'}),
    activeAccount:{current:async()=>({id})},
    credentialsFor:async()=>({apiKey:'MOCK_KEY',secret:'MOCK_SECRET'}),
    marketFor:async()=>({base:'BTC',quote:'USDT',ask:'50000',bid:'49900',step:'0.001',minQty:'0.001',maxQty:'1',minNotional:'5',at:NOW}),
    balanceFor:async()=>({freeBase:'1',freeQuote:'100',at:NOW}),
    positionFor:async()=>({accountId:id,symbol:'BTCUSDT',verified:true,ownedBase:'1',exposureQuote:'0',at:NOW}),
    stateFor:async()=>({enabled:true,pending:true,maxDailyLoss:'20',dailyPnl:'0',at:NOW}),
    reservationStore:{reserve:async()=>{events.push('reserve');return true;}},
    submit:async()=>{events.push('submit');return {status:'ACKNOWLEDGED'};},
    markUnknown:async()=>{events.push('unknown');return true;},
    ...overrides
  };
  return {run:createDemoTradingRuntime(deps).run,events,stop:()=>{allowed=false;}};
}

test('off by default: no I/O, even with injected providers', async () => {
  let reads=0;
  const deps={policyFor:async()=>{reads++;throw Error('unexpected');}};
  const runtime=createDemoTradingRuntime(deps);
  assert.deepEqual(await runtime.run(intent),{status:'DISABLED',executionAllowed:false});
  assert.equal(reads,0);
});

test('valid guarded demo decision reserves, submits exactly once, then marks unknown', async () => {
  const x=setup();
  const result=await x.run(intent);
  assert.equal(result.status,'ACKNOWLEDGED');
  assert.equal(result.executionAllowed,false);
  assert.match(result.orderId,/^shd_[0-9a-f]{32}$/);
  assert.deepEqual(x.events,['reserve','submit','unknown']);
});

test('no order when active account mismatches', async () => {
  const x=setup({activeAccount:{current:async()=>({id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'})}});
  assert.equal((await x.run(intent)).status,'ACCOUNT_CHANGED');
  assert.deepEqual(x.events,[]);
});

test('no reservation when risk or policy blocks', async () => {
  const tests=[
    {policyFor:async()=>({enabled:false,symbols:['BTCUSDT'],maxOrderQuote:'60',maxExposureQuote:'100'})},
    {balanceFor:async()=>({freeBase:'0',freeQuote:'2',at:NOW})},
    {positionFor:async()=>{throw Error('RISK_STOPPED');}}
  ];
  for (const o of tests) {
    const x=setup(o);
    assert.notEqual((await x.run(intent)).status,'ACKNOWLEDGED');
    assert.deepEqual(x.events,[]);
  }
});

test('stop after reservation prevents submission and keeps unresolved order', async () => {
  let stop;
  const x=setup({reservationStore:{reserve:async()=>{stop();return true;}}});
  stop=x.stop;
  const result=await x.run(intent);
  assert.equal(result.status,'RECONCILIATION_REQUIRED');
  assert.deepEqual(x.events,['unknown']);
});

test('database stop after reservation prevents submission and preserves reservation', async () => {
  let reads=0;
  const x=setup({stateFor:async()=>({enabled:false,pending:true,maxDailyLoss:'20',dailyPnl:'0',at:NOW + 0 * ++reads})});
  const result=await x.run(intent);
  assert.equal(result.status,'RECONCILIATION_REQUIRED');
  assert.deepEqual(x.events,['reserve','unknown']);
});

test('submit uncertainty is not retried and order is left for reconciliation', async () => {
  let count=0;
  const x=setup({submit:async()=>{count++;throw Error('timeout');}});
  const result=await x.run(intent);
  assert.equal(result.status,'RECONCILIATION_REQUIRED');
  assert.equal(count,1);
  assert.deepEqual(x.events,['reserve','unknown']);
});

test('second simultaneous invocation is rejected by single-flight guard', async () => {
  let release;
  const pending=new Promise(resolve=>{release=resolve;});
  const x=setup({marketFor:async()=>{await pending;return {base:'BTC',quote:'USDT',ask:'50000',bid:'49900',step:'0.001',minQty:'0.001',maxQty:'1',minNotional:'5',at:NOW};}});
  const first=x.run(intent);
  assert.equal((await x.run(intent)).status,'BUSY');
  release();
  assert.equal((await first).status,'ACKNOWLEDGED');
  assert.deepEqual(x.events,['reserve','submit','unknown']);
});
