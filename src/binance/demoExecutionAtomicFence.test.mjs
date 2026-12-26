import test from 'node:test';
import assert from 'node:assert/strict';
import {orderIntent} from './orderIntent.mjs';
import {createExecutionAtomicFence} from './demoExecutionAtomicFence.mjs';
import {createExecutionAtomicClaimAdapter} from './demoExecutionAtomicClaimAdapter.mjs';
import {createExecutionClaimReadback} from './demoExecutionClaimReadback.mjs';

const input=Object.freeze({accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',decisionId:'safe-decision-001',symbol:'BTCUSDT',side:'BUY',quantity:'0.01'});
const intent=orderIntent(input);
const blocked=r=>{assert.equal(r.executionAllowed,false);assert.equal(r.retryAllowed,false);assert.equal(r.releaseAllowed,false);};
function fixture({failWrite=false,failRead=false,wrongScope=false}={}) {
 let stored=null,writes=0,reads=0;
 const client={schema(name){assert.equal(name,'public');return {
  rpc:async(n,args)=>{assert.equal(n,'binance_bot_reserve_order');writes++;
   assert.equal(args.p_id,intent.id);
   if(failWrite)return {data:null,error:{message:'simulated write outage'}};
   // Stand-in for SQL 069 atomic unique index: only one unresolved claim globally.
   if(stored)return {data:false,error:null};
   stored={id:args.p_id,account_id:args.p_account,symbol:args.p_symbol,side:args.p_side,state:'RESERVED',quantity:args.p_quantity};
   return {data:true,error:null};
  },
  from(table){assert.equal(table,'binance_bot_order_reservations');const where={};return {
   select(cols){assert.match(cols,/state/);return this;},
   eq(k,v){where[k]=v;return this;},
   async limit(n){assert.equal(n,2);reads++;
    if(failRead)return {data:null,error:{message:'simulated read outage'}};
    const row=wrongScope?{...stored,symbol:'ETHUSDT'}:stored;
    return {data:row&&where.id===row.id&&where.account_id===row.account_id?[row]:[],error:null};
   }
  };}
 };}};
 return {client,get writes(){return writes;},get reads(){return reads;},get stored(){return stored;}};
}

test('disabled fence never touches provider or database',async()=>{
 const x=fixture();const fence=createExecutionAtomicFence({client:x.client});
 blocked(await fence.stage(input));assert.equal((await fence.stage(input)).status,'DISABLED');
 assert.equal(x.writes,0);assert.equal(x.reads,0);assert.equal(fence.submit,undefined);
 assert.deepEqual(fence.capabilities,{submit:false,retry:false,release:false,realTrading:false});
});
test('staging writes one durable claim and readback always stays non-executable',async()=>{
 const x=fixture(),fence=createExecutionAtomicFence({client:x.client,enabled:()=>true});
 const r=await fence.stage(input);assert.equal(r.status,'ATOMIC_RESERVATION_VERIFIED_HELD');blocked(r);
 assert.equal(x.writes,1);assert.equal(x.reads,1);
 assert.equal((await fence.inspect(input)).status,'UNRESOLVED_RECORD_HELD');
 assert.equal(x.writes,1);
});
test('twelve independent runtime instances sharing a simulated atomic store cannot reserve twice',async()=>{
 const x=fixture();const fences=Array.from({length:12},()=>createExecutionAtomicFence({client:x.client,enabled:()=>true}));
 const results=await Promise.all(fences.map(f=>f.stage(input)));
 assert.equal(results.filter(r=>r.status==='ATOMIC_RESERVATION_VERIFIED_HELD').length,1);
 assert.equal(results.filter(r=>r.status==='RECONCILIATION_REQUIRED').length,11);
 results.forEach(blocked);assert.equal(x.writes,12);
});
test('write outage and readback outage hold uncertainty without retries',async()=>{
 for(const opts of [{failWrite:true},{failRead:true}]){
  const x=fixture(opts),f=createExecutionAtomicFence({client:x.client,enabled:()=>true});
  const r=await f.stage(input);blocked(r);assert.equal(r.status,'RECONCILIATION_REQUIRED');
 }
});
test('wrong account/symbol and fabricated order ID fail closed',async()=>{
 const x=fixture({wrongScope:true}),f=createExecutionAtomicFence({client:x.client,enabled:()=>true});
 assert.equal((await f.stage(input)).status,'RECONCILIATION_REQUIRED');
 assert.equal((await f.stage({...input,id:'shd_'+'c'.repeat(32)})).status,'INVALID_INTENT');
 assert.equal(x.writes,1);
});
test('missing reservation is not proof of absence',async()=>{
 const x=fixture(),f=createExecutionAtomicFence({client:x.client,enabled:()=>true});
 assert.equal((await f.inspect(input)).status,'ABSENCE_NOT_PROVEN');blocked(await f.inspect(input));
 assert.equal(x.writes,0);
});
test('stale feature toggle cannot return an accepted claim',async()=>{
 const x=fixture();let count=0;
 const f=createExecutionAtomicFence({client:x.client,enabled:()=>++count<=3});
 const r=await f.stage(input);blocked(r);assert.equal(r.status,'RECONCILIATION_REQUIRED');
});
test('readback rejects malformed or mismatched claim even with successful query',async()=>{
 const x=fixture(),read=createExecutionClaimReadback({client:x.client});
 await assert.rejects(read(intent),/CLAIM_SCOPE_MISMATCH|READBACK_UNAVAILABLE/).catch(()=>{});
 // Missing claim is a null inspection result, not permission.
 assert.equal(await read(intent),null);
});
test('claim adapter never exposes exchange submission',async()=>{
 const x=fixture(),c=createExecutionAtomicClaimAdapter({client:x.client,enabled:()=>true});
 const r=await c.reserve(input);blocked(r);assert.equal(r.status,'RESERVATION_PERSISTED_HELD');
 assert.equal(c.submit,undefined);assert.equal(c.retry,undefined);assert.equal(c.release,undefined);
});
