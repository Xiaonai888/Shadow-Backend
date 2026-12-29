import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitRevisionBoundRearm} from './protectiveExitRevisionBoundRearm.mjs';
const scope={accountId:'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
 entryReservationId:'shd_'+'1'.repeat(32),exitReservationId:'shd_'+'2'.repeat(32),symbol:'BTCUSDT'};
const initial=[scope.accountId,scope.entryReservationId,scope.exitReservationId,'BTCUSDT',
 '399000000000000000','22','1767348000000','11','1767261600000'].join(':');
const review=(revisionKey=initial)=>({status:'PARTIAL_EXIT_REARM_REVIEW_READY',
 executionAllowed:false,rearmAllowed:false,submitAllowed:false,retryAllowed:false,revisionKey});
const on={enabled:()=>true,isolatedStaging:()=>true,revisionRpcReady:()=>true,approved:async()=>true};
function fixture(options={}){
 const calls=[];let responses=options.responses??[review(),review()];
 const client={schema:()=>({rpc:async(name,args)=>{calls.push(['rpc',name,args]);
  return options.rpcResponse??{data:true,error:null};}})};
 const reader={inspect:async()=>{calls.push(['read']);return responses.shift()??review();}};
 const gate=createProtectiveExitRevisionBoundRearm({client,reader,...on,...options});
 return {gate,calls};
}
test('default OFF, missing revision RPC and invalid scope make zero IO',async()=>{
 const calls=[],client={schema:()=>({rpc:()=>{calls.push('rpc');}})};
 const r=createProtectiveExitRevisionBoundRearm({client});
 assert.equal((await r.run(scope)).status,'DISABLED');
 const f=fixture({revisionRpcReady:()=>false});
 assert.equal((await f.gate.run(scope)).status,'REVISION_BOUND_SQL_NOT_READY');
 assert.equal((await f.gate.run({...scope,symbol:'BAD'})).status,'INVALID_SCOPE');
 assert.deepEqual(f.calls,[]);assert.deepEqual(calls,[]);
});
test('approved immutable revision binds every expected field and has no legacy RPC fallback',async()=>{
 const f=fixture();assert.equal((await f.gate.run(scope)).status,'REARM_REPORTED_AUDIT_REQUIRED');
 assert.deepEqual(f.calls.map(x=>x[0]),['read','read','rpc']);
 assert.equal(f.calls[2][1],'binance_bot_arm_protective_revision_bound');
 assert.deepEqual(Object.keys(f.calls[2][2]).sort(),[
  'p_account','p_entry','p_exit','p_symbol','p_expected_remaining',
  'p_expected_last_trade_id','p_expected_last_executed_at',
  'p_expected_armed_trade_id','p_expected_armed_executed_at'].sort());
 assert.equal((await f.gate.run(scope)).status,'MANUAL_RECONCILIATION_REQUIRED');
 assert.equal(f.calls.filter(x=>x[0]==='rpc').length,1);
});
test('approval rejection and revoked gate have no mutation',async()=>{
 const f=fixture({approved:async()=>false});
 assert.equal((await f.gate.run(scope)).status,'APPROVAL_REQUIRED');
 assert.equal(f.calls.some(x=>x[0]==='rpc'),false);
 let enabled=true,release;
 const pending=new Promise(resolve=>release=resolve);
 const g=fixture({enabled:()=>enabled,approved:()=>pending});
 const p=g.gate.run(scope);for(let n=0;n<12;n++)await Promise.resolve();
 enabled=false;release(true);
 assert.equal((await p).status,'APPROVAL_REQUIRED');
 assert.equal(g.calls.some(x=>x[0]==='rpc'),false);
});
test('changed evidence after approval cannot reach SQL',async()=>{
 const changed=initial.replace(':22:',':23:');
 const f=fixture({responses:[review(),review(changed)]});
 assert.equal((await f.gate.run(scope)).status,'EVIDENCE_CHANGED');
 assert.equal(f.calls.filter(x=>x[0]==='rpc').length,0);
});
test('unavailable RPC or SQL false is held forever without another mutation',async()=>{
 for(const rpcResponse of [{data:false,error:null},{data:null,error:{message:'unavailable'}}]){
  const f=fixture({rpcResponse});
  assert.equal((await f.gate.run(scope)).status,'REARM_RECONCILIATION_REQUIRED');
  assert.equal((await f.gate.run(scope)).status,'MANUAL_RECONCILIATION_REQUIRED');
  assert.equal(f.calls.filter(x=>x[0]==='rpc').length,1);
 }
});
test('concurrent requests cannot create two SQL calls',async()=>{
 let release;const wait=new Promise(resolve=>release=resolve);
 const f=fixture({approved:()=>wait});const first=f.gate.run(scope);
 for(let n=0;n<12;n++)await Promise.resolve();
 assert.equal((await f.gate.run(scope)).status,'BUSY');
 release(true);assert.equal((await first).status,'REARM_REPORTED_AUDIT_REQUIRED');
 assert.equal(f.calls.filter(x=>x[0]==='rpc').length,1);
});
