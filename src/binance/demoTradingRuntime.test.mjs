import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoTradingRuntime} from './demoTradingRuntime.mjs';

const id = '12345678-1234-1234-1234-123456789abc';
const intent = {accountId:id, decisionId:'decision-1', symbol:'BTCUSDT', side:'BUY', quantity:'0.001'};
const NOW = 1_800_000_000_000;
const market = {symbol:'BTCUSDT',base:'BTC',quote:'USDT',ask:'50000',bid:'49900',step:'0.001',minQty:'0.001',maxQty:'1',minNotional:'5',at:NOW};
const policy = {enabled:true,symbols:['BTCUSDT'],maxOrderQuote:'60',maxExposureQuote:'100',maxPortfolioQuote:'200'};
function setup(overrides={}) {
  const events=[];
  let allowed=true, reserved=false, databaseEnabled=true;
  const evidence={accountId:id,mode:'SPOT_DEMO',complete:true,at:NOW};
  const client={schema(name){assert.equal(name,'public');return {async rpc(name,args){
    assert.equal(args.p_account,id);
    if(name==='binance_bot_demo_portfolio_evidence') return {data:{...evidence,positions:[],pendingBuys:[]},error:null};
    if(name==='binance_bot_demo_reserved_risk_evidence' && reserved) return {data:{...evidence,reservationId:args.p_reservation,symbol:args.p_symbol,enabled:databaseEnabled,pending:true,portfolioIncludingReservationQuote:'50',reservedOrderQuote:'50'},error:null};
    throw Error('UNEXPECTED_RPC');
  }}}};
  const deps={client,enabled:()=>allowed,executionEnabled:()=>allowed,clock:()=>NOW,
    policyFor:async()=>policy,activeAccount:{current:async()=>({id})},
    credentialsFor:async()=>({apiKey:'MOCK_KEY',secret:'MOCK_SECRET'}),
    marketFor:async()=>market,balanceFor:async()=>({freeBase:'1',freeQuote:'100',at:NOW}),
    positionFor:async()=>({accountId:id,symbol:'BTCUSDT',verified:true,ownedBase:'1',exposureQuote:'0',at:NOW}),
    stateFor:async()=>({accountId:id,symbol:'BTCUSDT',enabled:databaseEnabled,pending:reserved,maxDailyLoss:'20',dailyPnl:'0',at:NOW}),
    submit:async()=>{events.push('submit');return {status:'ACKNOWLEDGED'};},
    markUnknown:async()=>{events.push('unknown');return true;},...overrides};
  const store=overrides.reservationStore;
  deps.reservationStore={reserve:async request=>{const ok=store?await store.reserve(request):(events.push('reserve'),true);if(ok===true)reserved=true;return ok;}};
  return {run:createDemoTradingRuntime(deps).run,events,stop:()=>{allowed=false;},stopDatabase:()=>{databaseEnabled=false;}};
}
test('off by default: no I/O, even with injected providers',async()=>{let reads=0;const runtime=createDemoTradingRuntime({policyFor:async()=>{reads++;throw Error('unexpected');}});assert.deepEqual(await runtime.run(intent),{status:'DISABLED',executionAllowed:false});assert.equal(reads,0);});
test('valid guarded demo decision reserves, submits exactly once, then marks unknown',async()=>{const x=setup();const result=await x.run(intent);assert.equal(result.status,'ACKNOWLEDGED');assert.equal(result.executionAllowed,false);assert.match(result.orderId,/^shd_[0-9a-f]{32}$/);assert.deepEqual(x.events,['reserve','submit','unknown']);});
test('no order when active account mismatches',async()=>{const x=setup({activeAccount:{current:async()=>({id:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'})}});assert.equal((await x.run(intent)).status,'ACCOUNT_CHANGED');assert.deepEqual(x.events,[]);});
test('no reservation when risk or policy blocks',async()=>{for(const o of [{policyFor:async()=>({...policy,enabled:false})},{balanceFor:async()=>({freeBase:'0',freeQuote:'2',at:NOW})},{positionFor:async()=>{throw Error('RISK_STOPPED');}}]){const x=setup(o);assert.notEqual((await x.run(intent)).status,'ACKNOWLEDGED');assert.deepEqual(x.events,[]);}});
test('stop after reservation prevents submission and keeps unresolved order',async()=>{let stop;const x=setup({reservationStore:{reserve:async()=>{stop();return true;}}});stop=x.stop;assert.equal((await x.run(intent)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(x.events,[]);});
test('database stop after reservation prevents submission and preserves reservation',async()=>{let x;x=setup({reservationStore:{reserve:async()=>{x.events.push('reserve');x.stopDatabase();return true;}}});assert.equal((await x.run(intent)).status,'RECONCILIATION_REQUIRED');assert.deepEqual(x.events,['reserve','unknown']);});
test('submit uncertainty is not retried and order is left for reconciliation',async()=>{let count=0;const x=setup({submit:async()=>{count++;throw Error('timeout');}});assert.equal((await x.run(intent)).status,'RECONCILIATION_REQUIRED');assert.equal(count,1);assert.deepEqual(x.events,['reserve','unknown']);});
test('second simultaneous invocation is rejected by single-flight guard',async()=>{let release;const pending=new Promise(resolve=>{release=resolve;});const x=setup({marketFor:async()=>{await pending;return market;}});const first=x.run(intent);assert.equal((await x.run(intent)).status,'BUSY');release();assert.equal((await first).status,'ACKNOWLEDGED');assert.deepEqual(x.events,['reserve','submit','unknown']);});
test('missing durable evidence blocks reservation',async()=>{const x=setup({client:{schema:()=>({rpc:async()=>({data:null,error:{message:'unavailable'}})})}});assert.equal((await x.run(intent)).status,'RISK_BLOCKED');assert.deepEqual(x.events,[]);});
