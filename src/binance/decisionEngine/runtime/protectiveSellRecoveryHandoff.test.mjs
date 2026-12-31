import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveSellRecoveryHandoff as create} from './protectiveSellRecoveryHandoff.mjs';
const accountId='77777777-7777-4777-8777-777777777777';
const id='shd_'+'8'.repeat(32);
const input={accountId,plan:{id,side:'SELL',symbol:'SOLUSDT'},held:{status:'RECOVERY_LOOKUP_REQUIRED',executionAllowed:false,orderId:id,symbol:'SOLUSDT'}};
const claim={account_id:accountId,order_id:id};
const reservation={id,account_id:accountId,symbol:'SOLUSDT',side:'SELL',state:'RESERVED'};
const on=()=>true;
const setup=(over={})=>create({readClaim:async()=>claim,
 readReservation:async()=>reservation,
 recovery:{run:async scope=>{assert.deepEqual(scope,{accountId,reservationId:id,symbol:'SOLUSDT',side:'SELL'});return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}},
 enabled:on,isolatedStaging:on,...over});
test('default off makes no database reads',async()=>{
 const h=setup({enabled:undefined,readClaim:()=>assert.fail()});
 assert.equal((await h.run(input)).status,'DISABLED_OR_BUSY');
});
test('valid held claim and exact pending SELL proceed to existing scoped recovery',async()=>{
 assert.deepEqual(await setup().run(input),{status:'RECONCILIATION_REQUIRED',executionAllowed:false});
});
test('wrong claim prevents reservation read and recovery',async()=>{
 for(const c of [null,{...claim,account_id:'other'},{...claim,order_id:'other'}]){
  const h=setup({readClaim:async()=>c,readReservation:()=>assert.fail(),recovery:{run:()=>assert.fail()}});
  assert.equal((await h.run(input)).status,'CLAIM_UNVERIFIED');
 }
});
test('wrong reservation owner / id / symbol / side / state block recovery',async()=>{
 for(const r of [null,{...reservation,id:'wrong'},{...reservation,account_id:'wrong'},
  {...reservation,symbol:'BTCUSDT'},{...reservation,side:'BUY'},
  {...reservation,state:'RECONCILED'}]){
  const h=setup({readReservation:async()=>r,recovery:{run:()=>assert.fail()}});
  assert.equal((await h.run(input)).status,'RESERVATION_UNVERIFIED');
 }
});
test('exact readback order and no claim query for invalid held proof',async()=>{
 const calls=[];
 const h=setup({readClaim:async()=>{calls.push('claim');return claim;},
 readReservation:async(a,o,s)=>{calls.push('reservation');assert.deepEqual([a,o,s],[accountId,id,'SOLUSDT']);return reservation;},
 recovery:{run:async()=>{calls.push('recovery');return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}}});
 assert.equal((await h.run(input)).status,'RECONCILIATION_REQUIRED');
 assert.deepEqual(calls,['claim','reservation','recovery']);
 const rejected=setup({readClaim:()=>assert.fail()});
 assert.equal((await rejected.run({...input,plan:{...input.plan,side:'BUY'}})).status,'INVALID_SCOPE');
});
test('revoke and single-flight during claim read',async()=>{
 let resolve;
 const h=setup({readClaim:()=>new Promise(r=>{resolve=r;}),readReservation:()=>assert.fail()});
 const pending=h.run(input);
 assert.equal((await h.run(input)).status,'DISABLED_OR_BUSY');
 h.revoke();resolve(claim);
 assert.equal((await pending).status,'CLAIM_UNVERIFIED');
});
test('revoke after reservation read begins blocks central recovery',async()=>{
 let resolve;const h=setup({readReservation:()=>new Promise(r=>{resolve=r;}),recovery:{run:()=>assert.fail()}});
 const pending=h.run(input);await Promise.resolve();
 h.revoke();resolve(reservation);
 assert.equal((await pending).status,'RESERVATION_UNVERIFIED');
});
test('unsafe recovery result can never grant execution',async()=>{
 const h=setup({recovery:{run:async()=>({status:'COMPLETE',executionAllowed:true})}});
 assert.equal((await h.run(input)).status,'RECONCILIATION_REQUIRED');
});
test('reader error remains fail-closed',async()=>{
 const h=setup({readReservation:async()=>{throw Error('PRIVATE_DATABASE_ERROR');},recovery:{run:()=>assert.fail()}});
 const result=await h.run(input);
 assert.equal(result.status,'RECONCILIATION_REQUIRED');
 assert.doesNotMatch(JSON.stringify(result),/PRIVATE_DATABASE_ERROR/);
});
test('invalid required dependencies rejected',()=>{
 assert.throws(()=>create({readClaim:async()=>claim,recovery:{run:async()=>({})}}),/INVALID_RECOVERY_HANDOFF/);
});

test('mutable caller input cannot change symbol after claim read starts',async()=>{
 const mutable=structuredClone(input);let resolve;let seen;
 const h=setup({readClaim:()=>new Promise(r=>{resolve=r;}),readReservation:async(a,o,s)=>{seen=s;return reservation;}});
 const pending=h.run(mutable);mutable.plan.symbol='BTCUSDT';resolve(claim);
 assert.equal((await pending).status,'RECONCILIATION_REQUIRED');assert.equal(seen,'SOLUSDT');
});
