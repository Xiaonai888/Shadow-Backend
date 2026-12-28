import test from 'node:test';
import assert from 'node:assert/strict';
import {orderIntent} from './orderIntent.mjs';
import {createExecutionClaimReadback} from './demoExecutionClaimReadback.mjs';
import {createExecutionAtomicFence} from './demoExecutionAtomicFence.mjs';

const input=Object.freeze({
  accountId:'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  decisionId:'geometry-regression-01',
  symbol:'BTCUSDT',side:'BUY',quantity:'0.0100'
});
const intent=orderIntent(input);

function fakeClient({quantity='0.0100',state='RESERVED',loseRead=false}={}) {
  let writes=0,reads=0;
  const row={id:intent.id,account_id:intent.accountId,symbol:intent.symbol,
    side:intent.side,state,quantity};
  const client={schema(name){assert.equal(name,'public');return {
    async rpc(name){assert.equal(name,'binance_bot_reserve_order');writes++;return {data:true};},
    from(table){assert.equal(table,'binance_bot_order_reservations');const filters={};
      return {select(){return this;},eq(k,v){filters[k]=v;return this;},
        async limit(n){assert.equal(n,2);reads++;
          if(loseRead)return {data:null,error:{message:'read failed'}};
          return {data:Object.entries(filters).every(([k,v])=>row[k]===v)?[{...row}]:[],error:null};
        }};
    }
  };}};
  return {client,get writes(){return writes;},get reads(){return reads;}};
}

const held=r=>{
  assert.equal(r.executionAllowed,false);
  assert.equal(r.retryAllowed,false);
  assert.equal(r.releaseAllowed,false);
};

test('canonical numeric quantity matches even with different decimal formatting',async()=>{
  const x=fakeClient({quantity:'0.01'});
  const row=await createExecutionClaimReadback({client:x.client})(intent);
  assert.equal(row.quantity,'0.01');
  assert.equal(x.reads,1);
});

test('wrong quantity cannot be verified as a persisted reservation',async()=>{
  const x=fakeClient({quantity:'0.02'});
  await assert.rejects(createExecutionClaimReadback({client:x.client})(intent),/CLAIM_SCOPE_MISMATCH/);
  const fence=createExecutionAtomicFence({client:x.client,enabled:()=>true});
  const r=await fence.stage(input);
  assert.equal(r.status,'RECONCILIATION_REQUIRED');held(r);
  assert.equal(x.writes,1);
});

test('UNKNOWN readback is unresolved but never freshly verified as RESERVED',async()=>{
  const x=fakeClient({state:'UNKNOWN'});
  const fence=createExecutionAtomicFence({client:x.client,enabled:()=>true});
  const r=await fence.stage(input);
  assert.equal(r.status,'RECONCILIATION_REQUIRED');held(r);
  assert.equal(x.writes,1);
  const inspected=await fence.inspect(input);
  assert.equal(inspected.status,'UNRESOLVED_RECORD_HELD');held(inspected);
  assert.equal(x.writes,1);
});

test('exact RESERVED readback remains held, never executable',async()=>{
  const x=fakeClient();
  const fence=createExecutionAtomicFence({client:x.client,enabled:()=>true});
  const result=await fence.stage(input);
  assert.equal(result.status,'ATOMIC_RESERVATION_VERIFIED_HELD');held(result);
  assert.equal(x.writes,1);
});

test('failed readback cannot become approval or retry',async()=>{
  const x=fakeClient({loseRead:true});
  const fence=createExecutionAtomicFence({client:x.client,enabled:()=>true});
  const result=await fence.stage(input);
  assert.equal(result.status,'RECONCILIATION_REQUIRED');held(result);
  assert.equal(x.writes,1);
});
