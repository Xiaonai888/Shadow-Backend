import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitAtomicHandoff} from './protectiveExitAtomicHandoff.mjs';
const scope={accountId:'12345678-1234-1234-1234-123456789abc',
 entryReservationId:'shd_'+'a'.repeat(32),exitReservationId:'shd_'+'b'.repeat(32),symbol:'BTCUSDT'};
function fixture({enabled=()=>false,isolatedStaging=()=>false,approved=()=>false,
 preStatus='PROTECTIVE_EXIT_RECOVERY_PRECHECK_VERIFIED',rpcResponse={data:true,error:null},
 prePromise=null,rpcPromise=null}={}){
 const calls=[];
 const client={schema(s){assert.equal(s,'public');return {async rpc(method,args){
  calls.push({method,args});if(rpcPromise)return rpcPromise;return rpcResponse;}}}};
 const preflight={async inspect(s){calls.push({pre:s});if(prePromise)return prePromise;
  return {...s,status:preStatus,executionAllowed:false};}};
 return {handoff:createProtectiveExitAtomicHandoff({client,preflight,enabled,isolatedStaging,approved}),calls};
}
const on={enabled:()=>true,isolatedStaging:()=>true,approved:async()=>true};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
test('default disabled no preflight or DB work',async()=>{
 const f=fixture();assert.equal((await f.handoff.run(scope)).status,'DISABLED');assert.equal(f.calls.length,0);
});
test('requires all three independent switches',async()=>{
 for(const key of ['enabled','isolatedStaging','approved']){
  const f=fixture({...on,[key]:()=>false});
  assert.equal((await f.handoff.run(scope)).status,'DISABLED');assert.equal(f.calls.length,0);}
});
test('invalid scope rejected before switches and database',async()=>{
 const f=fixture(on);
 for(const patch of [{accountId:'bad'},{symbol:'BTCUSD'},{exitReservationId:scope.entryReservationId}])
   assert.equal((await f.handoff.run({...scope,...patch})).status,'INVALID_SCOPE');
 assert.equal(f.calls.length,0);
});
test('one verified explicit handoff uses exactly one existing SQL 118 RPC',async()=>{
 const f=fixture(on);const r=await f.handoff.run(scope);
 assert.equal(r.status,'ATOMIC_CONTINUATION_REPORTED_AUDIT_REQUIRED');
 assert.equal(r.executionAllowed,false);assert.equal(r.submitAllowed,false);
 assert.deepEqual(f.calls[1],{method:'binance_bot_release_and_continue_protective',
  args:{p_account:scope.accountId,p_reservation:scope.exitReservationId}});
 assert.equal((await f.handoff.run(scope)).status,'MANUAL_RECONCILIATION_REQUIRED');
 assert.equal(f.calls.length,2);
});
test('failed preflight prevents mutation and allows a fresh explicit review',async()=>{
 const f=fixture({...on,preStatus:'LEDGER_VERIFICATION_REQUIRED'});
 for(let i=0;i<2;i++)assert.equal((await f.handoff.run(scope)).status,'PREFLIGHT_REJECTED');
 assert.equal(f.calls.every(x=>x.pre),true);
});
test('revocation after preflight prevents mutation',async()=>{
 let approvals=0;const f=fixture({...on,approved:async()=>++approvals===1});
 assert.equal((await f.handoff.run(scope)).status,'DISABLED');
 assert.equal(f.calls.length,1);
});
test('RPC false, thrown error or uncertain result holds forever without retry',async()=>{
 for(const rpcResponse of [{data:false,error:null},{data:null,error:{message:'unknown'}}]){
  const f=fixture({...on,rpcResponse});
  assert.equal((await f.handoff.run(scope)).status,'ATOMIC_CONTINUATION_RECONCILIATION_REQUIRED');
  assert.equal((await f.handoff.run(scope)).status,'MANUAL_RECONCILIATION_REQUIRED');
  assert.equal(f.calls.length,2);}
 const f=fixture({...on,rpcPromise:Promise.reject(Error('timeout'))});
 assert.equal((await f.handoff.run(scope)).status,'ATOMIC_CONTINUATION_RECONCILIATION_REQUIRED');
 assert.equal((await f.handoff.run(scope)).status,'MANUAL_RECONCILIATION_REQUIRED');
});
test('concurrency rejects duplicate while preflight pending',async()=>{
 let release;const latch=new Promise(resolve=>release=resolve);
 const f=fixture({...on,prePromise:latch.then(()=>({...scope,
  status:'PROTECTIVE_EXIT_RECOVERY_PRECHECK_VERIFIED',executionAllowed:false}))});
 const p=f.handoff.run(scope);
 await Promise.resolve();await Promise.resolve();await Promise.resolve();
 assert.equal((await f.handoff.run(scope)).status,'HANDOFF_BUSY');
 release();assert.equal((await p).status,'ATOMIC_CONTINUATION_REPORTED_AUDIT_REQUIRED');
 assert.equal(f.calls.filter(x=>x.method).length,1);
});
test('worker stop while first async approval is pending prevents preflight and RPC',async()=>{
 const gate=deferred();let enabled=true;
 const f=fixture({...on,enabled:()=>enabled,approved:()=>gate.promise});
 const pending=f.handoff.run(scope);enabled=false;gate.resolve(true);
 assert.equal((await pending).status,'DISABLED');assert.equal(f.calls.length,0);
});
test('isolation revocation during second async approval prevents RPC',async()=>{
 const gate=deferred();let staging=true,approvals=0;
 const f=fixture({...on,isolatedStaging:()=>staging,
  approved:()=>++approvals===1?Promise.resolve(true):gate.promise});
 const pending=f.handoff.run(scope);
 // Let first approval and preflight finish before resolving the second approval.
 for(let n=0;n<12&&approvals<2;n++)await Promise.resolve();
 assert.equal(approvals,2);
 staging=false;gate.resolve(true);
 assert.equal((await pending).status,'DISABLED');
 assert.equal(f.calls.filter(x=>x.method).length,0);
 assert.equal(f.calls.filter(x=>x.pre).length,1);
});
