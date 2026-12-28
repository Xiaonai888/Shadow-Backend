import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoLimitRecoveryAssembly,
 createDemoLimitExecutionRecoveryEntrypoint} from './demoLimitRecoveryAssembly.mjs';
const accountId='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const id='shd_'+'b'.repeat(32);
const other='shd_'+'c'.repeat(32);
function mockClient(rows){
 let reads=0;
 const client={schema(name){assert.equal(name,'public');return {
  from(table){assert.equal(table,'binance_bot_order_reservations');return {
   select(){return {eq(){return {eq(){return {limit:async()=>{
    reads++;return {data:rows};
   }};}};}};}
  };}
 };}};
 return {client,reads:()=>reads};
}
function compose({dispatchStatus='ACKNOWLEDGED',recoveryStatus='RELEASED',
  rows=[{id,account_id:accountId,side:'BUY',state:'UNKNOWN'}],
  throwRecovery=false,enabled=()=>true}={}){
 const f=mockClient(rows);
 let dispatchCalls=0,recoveryCalls=0;
 const assembly=createDemoLimitRecoveryAssembly({client:f.client,accountId,enabled,
  dispatch:{run:async requested=>{dispatchCalls++;return {
   status:dispatchStatus,orderId:requested,executionAllowed:false};}},
  recovery:{run:async()=>{recoveryCalls++;if(throwRecovery)throw Error('TEMPORARY_OUTAGE');
   return {status:recoveryStatus,executionAllowed:false};}}});
 return {assembly,reads:f.reads,calls:()=>({dispatchCalls,recoveryCalls})};
}
test('central global RELEASED is not a claim for this LIMIT order',async()=>{
 const f=compose();const r=await f.assembly.run(id);
 assert.deepEqual(r,{status:'RECOVERY_REQUIRED',orderId:id,
  recoveryObserved:'RELEASED',reservationState:'UNKNOWN',executionAllowed:false});
 assert.deepEqual(f.calls(),{dispatchCalls:1,recoveryCalls:1});
 assert.equal(f.reads(),1);
 assert.equal((await f.assembly.run(id)).status,'RECOVERY_REQUIRED');
 assert.deepEqual(f.calls(),{dispatchCalls:1,recoveryCalls:1});
});
test('durable RECONCILED is observational, never execution permission',async()=>{
 const f=compose({rows:[{id,account_id:accountId,side:'BUY',state:'RECONCILED'}]});
 const r=await f.assembly.run(id);
 assert.equal(r.reservationState,'RECONCILED');
 assert.equal(r.status,'RECOVERY_REQUIRED');assert.equal(r.executionAllowed,false);
});
test('recovery exception still permits one scoped readback without a second dispatch',async()=>{
 const f=compose({throwRecovery:true});
 const r=await f.assembly.run(id);
 assert.equal(r.recoveryObserved,'UNAVAILABLE');
 assert.equal(r.reservationState,'UNKNOWN');
 assert.deepEqual(f.calls(),{dispatchCalls:1,recoveryCalls:1});
 assert.equal(f.reads(),1);
});
test('unrecognized dispatch response never triggers recovery or readback',async()=>{
 const f=compose({dispatchStatus:'RISK_BLOCKED'});
 assert.equal((await f.assembly.run(id)).status,'RECOVERY_REQUIRED');
 assert.deepEqual(f.calls(),{dispatchCalls:1,recoveryCalls:0});
 assert.equal(f.reads(),0);
});
test('wrong durable order scope is UNAVAILABLE, not RELEASED',async()=>{
 const f=compose({rows:[{id:other,account_id:accountId,side:'BUY',state:'RECONCILED'}]});
 const r=await f.assembly.run(id);
 assert.equal(r.reservationState,'UNAVAILABLE');
 assert.equal(r.status,'RECOVERY_REQUIRED');
});
test('recovery readback unavailable never upgrades global cached release',async()=>{
 const f=compose({rows:[]});
 const r=await f.assembly.run(id);
 assert.equal(r.reservationState,'UNAVAILABLE');
 assert.equal(r.status,'RECOVERY_REQUIRED');
});
test('disabled assembly makes no database, dispatch, or recovery I/O',async()=>{
 const f=compose({enabled:()=>false});
 assert.deepEqual(await f.assembly.run(id),{status:'DISABLED',executionAllowed:false});
 assert.deepEqual(f.calls(),{dispatchCalls:0,recoveryCalls:0});
 assert.equal(f.reads(),0);
});
test('invalid account and missing adapters fail at construction',()=>{
 assert.throws(()=>createDemoLimitRecoveryAssembly({}),/INVALID_SCOPE/);
 assert.throws(()=>createDemoLimitExecutionRecoveryEntrypoint({}),/INVALID_LIMIT_RECOVERY_ENTRYPOINT/);
});
test('real entrypoint composition defaults OFF and performs zero I/O',async()=>{
 let io=0;
 const client={schema(){io++;throw Error('NO_IO_ALLOWED');}};
 const entry=createDemoLimitExecutionRecoveryEntrypoint({
  client,accountId,draftFor:async()=>{io++;throw Error('NO_DRAFT');},
  readback:async()=>{io++;throw Error('NO_READBACK');},
  activeAccount:{current:async()=>{io++;throw Error('NO_ACCOUNT');}},
  riskChecks:{beforeSubmission:async()=>{io++;return true;}},
  credentialsFor:async()=>{io++;throw Error('NO_CREDENTIAL');},
  vault:{open:()=>{io++;throw Error('NO_VAULT');}},
  fetcher:async()=>{io++;throw Error('NO_NETWORK');},
 });
 assert.deepEqual(await entry.run(id),{status:'DISABLED',executionAllowed:false});
 assert.equal(io,0);
});
test('partial gates cannot accidentally enable a real entrypoint',async()=>{
 let io=0;
 const entry=createDemoLimitExecutionRecoveryEntrypoint({
  client:{schema(){io++;throw Error('NO_IO');}},accountId,
  draftFor:async()=>{io++;throw Error('NO_DRAFT');},readback:async()=>null,
  activeAccount:{current:async()=>({id:accountId})},
  riskChecks:{beforeSubmission:async()=>true},credentialsFor:async()=>({apiKey:'x',secret:'y'}),
  vault:{open:()=>({apiKey:'x',secret:'y'})},fetcher:async()=>{io++;throw Error('NETWORK');},
  enabled:()=>true,dispatchEnabled:()=>true // recoveryEnabled omitted -> OFF
 });
 assert.equal((await entry.run(id)).status,'DISABLED');assert.equal(io,0);
});
