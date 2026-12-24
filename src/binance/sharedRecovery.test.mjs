import test from 'node:test';
import assert from 'node:assert/strict';
import {createSharedRecovery} from './sharedRecovery.mjs';

const account='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const id='shd_'+'a'.repeat(32);
const now=Date.UTC(2026,0,1);
const row={id,account_id:account,symbol:'BTCUSDT',side:'BUY',state:'RESERVED',quantity:'1'};
const trade={id:1,orderId:7,symbol:'BTCUSDT',isBuyer:true,qty:'1',quoteQty:'10',commissionAsset:'BTC',commission:'0.01',time:now};
const fill={order:{clientOrderId:id,symbol:'BTCUSDT',side:'BUY',orderId:7,
 status:'FILLED',executedQty:'1',cummulativeQuoteQty:'10'},trades:[trade]};

function setup({reservation=row,packet=fill,failRpc='',market={base:'BTC',quote:'USDT'}}={}){
 let timestamp=now,probes=0,creds=0,markets=0;
 const calls=[];
 const client={schema:()=>({rpc:async(name)=>{
  calls.push(name);
  if(name===failRpc)return {error:{message:'mock failure'},data:null};
  if(name==='binance_bot_pending_order')return {data:[reservation]};
  return {data:true};
 }})};
 const recovery=createSharedRecovery({client,clock:()=>timestamp,
  credentialsFor:async()=>{creds++;return {apiKey:'local-mock',secret:'local-mock'};},
  marketFor:async()=>{markets++;return market;},
  probe:async()=>{probes++;if(packet instanceof Error)throw packet;return packet;}});
 return {recovery,calls,counts:()=>({probes,creds,markets}),advance:()=>timestamp+=300000};
}
const releaseRpc='binance_bot_release_verified_order';
const fillRpc='binance_bot_record_fill_summary';
const eventRpc='binance_bot_apply_position_trade';

// One explicit check reuses the existing central coordinator and ledger RPCs.
test('full BUY with base-asset commission is reconciled once',async()=>{
 const s=setup();assert.equal((await s.recovery.run()).status,'RELEASED');
 assert.deepEqual(s.counts(),{probes:1,creds:1,markets:1});
 assert.equal(s.calls.filter(x=>x===releaseRpc).length,1);
 assert.equal(s.calls.filter(x=>x===eventRpc).length,1);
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
  const s=setup({reservation,packet});
  assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
  assert.equal(s.calls.includes(releaseRpc),false);
  assert.equal(s.calls.includes(eventRpc),false);
  assert.equal(s.calls.includes(fillRpc),false);
 });
}
for(const rpc of [fillRpc,eventRpc,'binance_bot_verify_position_order',releaseRpc]){
 test(rpc+' failure never reports release',async()=>{
  const s=setup({failRpc:rpc});
  assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
  if(rpc!==releaseRpc)assert.equal(s.calls.includes(releaseRpc),false);
 });
}
test('wrong market stops before writes',async()=>{
 const s=setup({market:{base:'ETH',quote:'USDT'}});
 assert.equal((await s.recovery.run()).status,'RECONCILIATION_REQUIRED');
 assert.equal(s.calls.includes(fillRpc),false);
});
test('SELL full fill uses same recovery path, not a new submitter',async()=>{
 const sell={...row,side:'SELL'};
 const order={...fill.order,side:'SELL'};
 const trades=[{...trade,isBuyer:false,commissionAsset:'USDT'}];
 const s=setup({reservation:sell,packet:{order,trades}});
 assert.equal((await s.recovery.run()).status,'RELEASED');
 assert.equal(s.calls.includes(releaseRpc),true);
});
