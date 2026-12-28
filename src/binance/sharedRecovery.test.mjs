import test from 'node:test';
import assert from 'node:assert/strict';
import {createSharedRecovery} from './sharedRecovery.mjs';

const account='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const id='shd_'+'a'.repeat(32);
const now=Date.UTC(2026,0,1);
const row={id,account_id:account,symbol:'BTCUSDT',side:'BUY',state:'RESERVED',quantity:'1'};
const trade={id:1,orderId:7,symbol:'BTCUSDT',isBuyer:true,qty:'1',quoteQty:'10',commissionAsset:'BTC',commission:'0.01',time:now};
const fill={order:{clientOrderId:id,symbol:'BTCUSDT',side:'BUY',orderId:7,
 status:'FILLED',origQty:'1',executedQty:'1',cummulativeQuoteQty:'10'},trades:[trade]};

function setup({reservation=row,packet=fill,failRpc='',market={base:'BTC',quote:'USDT'},
 atomicProtectiveRelease=false,atomicResponse={data:true}}={}){
 let timestamp=now,probes=0,creds=0,markets=0;
 const calls=[];
 const client={schema:()=>({rpc:async(name,args)=>{
  calls.push({name,args});
  if(name===failRpc)return {error:{message:'mock failure'},data:null};
  if(name==='binance_bot_pending_order')return {data:[reservation]};
  if(name==='binance_bot_release_and_continue_protective')return atomicResponse;
  return {data:true};
 }})};
 const recovery=createSharedRecovery({client,clock:()=>timestamp,atomicProtectiveRelease,
  credentialsFor:async()=>{creds++;return {apiKey:'local-mock',secret:'local-mock'};},
  marketFor:async()=>{markets++;return market;},
  probe:async()=>{probes++;if(packet instanceof Error)throw packet;return packet;}});
 return {recovery,calls,methods:()=>calls.map(x=>x.name),counts:()=>({probes,creds,markets}),advance:()=>timestamp+=300000};
}
const releaseRpc='binance_bot_release_verified_order';
const atomicRpc='binance_bot_release_and_continue_protective';
const fillRpc='binance_bot_record_fill_summary';
const eventRpc='binance_bot_apply_position_trade';

test('full BUY with base-asset commission is reconciled once',async()=>{
 const s=setup();assert.equal((await s.recovery.run()).status,'RELEASED');
 assert.deepEqual(s.counts(),{probes:1,creds:1,markets:1});
 assert.equal(s.methods().filter(x=>x===releaseRpc).length,1);
 assert.equal(s.methods().filter(x=>x===eventRpc).length,1);
});
test('single flight and existing five-minute cooldown remain unchanged',async()=>{
 const s=setup();const one=s.recovery.run();assert.equal(one,s.recovery.run());
 await one;await s.recovery.run();assert.equal(s.counts().probes,1);
 s.advance();await s.recovery.run();assert.equal(s.counts().probes,2);
});
for(const [label,reservation,packet] of [
 ['old SQL return missing state',{...row,state:undefined},fill],
 ['old SQL return missing quantity',{...row,quantity:undefined},fill],
 ['partial pending',row,{...fill,order:{...fill.order,status:'PARTIALLY_FILLED'}}],
 ['exchange NEW',row,{...fill,order:{...fill.order,status:'NEW',executedQty:'0',cummulativeQuoteQty:'0'},trades:[]}],
 ['unknown exchange response',row,new Error('EXCHANGE_UNAVAILABLE')],
 ['rejected after zero fill',row,{...fill,order:{...fill.order,status:'REJECTED',executedQty:'0',cummulativeQuoteQty:'0'},trades:[]}],
 ['terminal partial cancel',row,{...fill,order:{...fill.order,status:'CANCELED',executedQty:'0.5',cummulativeQuoteQty:'5'},trades:[{...trade,qty:'0.5',quoteQty:'5'}]}],
 ['duplicate trade ids',row,{...fill,trades:[trade,trade]}],
 ['incorrect fill total',row,{...fill,order:{...fill.order,executedQty:'2'}}],
 ['wrong exchange order',row,{...fill,order:{...fill.order,clientOrderId:'wrong'}}],
 ['overfilled reservation',{...row,quantity:'0.5'},fill],
 ]){
 test(label+' keeps reservation unresolved',async()=>{
  const s=setup({reservation,packet,atomicProtectiveRelease:true});
  assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
  assert.equal(s.methods().includes(releaseRpc),false);
  assert.equal(s.methods().includes(atomicRpc),false);
  assert.equal(s.methods().includes(eventRpc),false);
  assert.equal(s.methods().includes(fillRpc),false);
 });
}
for(const rpc of [fillRpc,eventRpc,'binance_bot_verify_position_order',releaseRpc]){
 test(rpc+' failure never reports release',async()=>{
  const s=setup({failRpc:rpc});
  assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
  if(rpc!==releaseRpc)assert.equal(s.methods().includes(releaseRpc),false);
 });
}
test('wrong market stops before writes',async()=>{
 const s=setup({market:{base:'ETH',quote:'USDT'}});
 assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
 assert.equal(s.methods().includes(fillRpc),false);
});
test('SELL full fill uses same recovery path, not a new submitter',async()=>{
 const sell={...row,side:'SELL'};
 const order={...fill.order,side:'SELL'};
 const trades=[{...trade,isBuyer:false,commissionAsset:'USDT'}];
 const s=setup({reservation:sell,packet:{order,trades}});
 assert.equal((await s.recovery.run()).status,'RELEASED');
 assert.equal(s.methods().includes(releaseRpc),true);
});
// Batch 118: the switch is deliberately OFF by default, and the reviewed atomic
// RPC is only reached after every original accounting/release gate has passed.
test('atomic mode sends one scoped SQL RPC instead of legacy release',async()=>{
 const s=setup({atomicProtectiveRelease:true});
 assert.equal((await s.recovery.run()).status,'RELEASED');
 assert.equal(s.methods().includes(releaseRpc),false);
 assert.equal(s.methods().filter(x=>x===atomicRpc).length,1);
 assert.deepEqual(s.calls.find(x=>x.name===atomicRpc).args,
  {p_account:account,p_reservation:id});
});
for(const atomicResponse of [{data:false},{error:{message:'failed'},data:null}]){
 test('failed atomic transaction never falls back to unprotected release',async()=>{
  const s=setup({atomicProtectiveRelease:true,atomicResponse});
  assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
  assert.equal(s.methods().includes(releaseRpc),false);
  assert.equal(s.methods().filter(x=>x===atomicRpc).length,1);
 });
}
test('missing atomic SQL fails closed, never falls back',async()=>{
 const s=setup({atomicProtectiveRelease:true,failRpc:atomicRpc});
 assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
 assert.equal(s.methods().includes(releaseRpc),false);
});
test('invalid opt-in option rejected instead of coercing strings',()=>{
 assert.throws(()=>createSharedRecovery({atomicProtectiveRelease:'true'}),/INVALID_PROTECTIVE_RELEASE_CONFIG/);
});

// No.08: terminal partials now have a bounded operator diagnostic. Their
// reservation remains unresolved, and NO fill, position or release RPC runs.
for(const terminalStatus of ['CANCELED','EXPIRED','EXPIRED_IN_MATCH']) {
 test(terminalStatus+' verified partial is visible but never released',async()=>{
  const packet={order:{...fill.order,status:terminalStatus,executedQty:'0.5',cummulativeQuoteQty:'5'},
    trades:[{...trade,qty:'0.5',quoteQty:'5'}]};
  const s=setup({packet,atomicProtectiveRelease:true});
  const result=await s.recovery.run();
  assert.deepEqual(result,{status:'RECONCILIATION_REQUIRED',executionAllowed:false,
    reviewStatus:'TERMINAL_PARTIAL_EVIDENCE_HELD'});
  for(const name of [fillRpc,eventRpc,'binance_bot_verify_position_order',releaseRpc,atomicRpc])
    assert.equal(s.methods().includes(name),false,name);
  assert.equal(s.counts().probes,1);
 });
}
test('partial missing origQty never falsely gets verified diagnostic',async()=>{
 const packet={order:{...fill.order,status:'CANCELED',origQty:undefined,
   executedQty:'0.5',cummulativeQuoteQty:'5'},trades:[{...trade,qty:'0.5',quoteQty:'5'}]};
 const s=setup({packet});
 assert.deepEqual(await s.recovery.run(),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});
 assert.equal(s.methods().includes(fillRpc),false);
});
