import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitRuntimeCoordinator as create} from './protectiveExitRuntimeCoordinator.mjs';
const scope={accountId:'12345678-1234-1234-1234-123456789abc',entryReservationId:'shd_'+'a'.repeat(32),exitReservationId:'shd_'+'b'.repeat(32),symbol:'BTCUSDT',decisionId:'demo'};
const safeAudit={status:'CLOSED_HISTORY_RECORDED',executionAllowed:false,releaseAllowed:false,rearmAllowed:false};
const setup=(over={})=>{const calls=[];const service=create({enabled:()=>true,staging:{run:async()=>{calls.push('stage');return {status:'EXIT_RESERVED_VERIFIED_HELD',executionAllowed:false}}},handoff:{run:async()=>{calls.push('recover');return {status:'ATOMIC_CONTINUATION_REPORTED_AUDIT_REQUIRED',executionAllowed:false}}},history:{inspect:async()=>{calls.push('audit');return safeAudit}},...over});return {service,calls}};
test('stage once, hold',async()=>{const {service,calls}=setup();assert.equal((await service.stage(scope)).status,'RESERVATION_HELD');assert.equal((await service.stage(scope)).status,'MANUAL_REVIEW_REQUIRED');assert.deepEqual(calls,['stage'])});
test('recovery then validated closed history audit',async()=>{const {service,calls}=setup();assert.equal((await service.recover(scope)).status,'RECOVERY_AUDIT_RETURNED_MANUAL_REVIEW');assert.deepEqual(calls,['recover','audit'])});
test('partial history must still remain manual review with no rearm',async()=>{const {service}=setup({history:{inspect:async()=>({...safeAudit,status:'PARTIAL_HISTORY_RECORDED_REARM_REVIEW_REQUIRED'})}});assert.equal((await service.recover(scope)).status,'RECOVERY_AUDIT_RETURNED_MANUAL_REVIEW')});
test('disabled',async()=>{const {service,calls}=setup({enabled:()=>false});assert.equal((await service.stage(scope)).status,'DISABLED');assert.deepEqual(calls,[])});
test('invalid identity',async()=>{const {service,calls}=setup();assert.equal((await service.recover({...scope,exitReservationId:scope.entryReservationId})).status,'INVALID_SCOPE');assert.deepEqual(calls,[])});
test('uncertain handoff never audits',async()=>{const {service,calls}=setup({handoff:{run:async()=>{throw Error('timeout')}}});assert.equal((await service.recover(scope)).status,'MANUAL_REVIEW_REQUIRED');assert.deepEqual(calls,[])});
test('missing or unrecognized history status is not a successful audit',async()=>{
 for(const evidence of [{executionAllowed:false},
   {status:'HISTORY_MISSING',executionAllowed:false,releaseAllowed:false,rearmAllowed:false},
   {status:'CLOSED_HISTORY_RECORDED',executionAllowed:false},
   {...safeAudit,rearmAllowed:true},
   {...safeAudit,releaseAllowed:true},
   {...safeAudit,executionAllowed:true}]){
  const {service}=setup({history:{inspect:async()=>evidence}});
  assert.equal((await service.recover(scope)).status,'MANUAL_REVIEW_REQUIRED');
  assert.equal((await service.recover(scope)).status,'MANUAL_REVIEW_REQUIRED');
 }
});
test('stop while history query is pending rejects success but holds reservation',async()=>{
 let enabled=true,release;
 const pendingAudit=new Promise(resolve=>release=resolve);
 const {service}=setup({enabled:()=>enabled,history:{inspect:()=>pendingAudit}});
 const pending=service.recover(scope);
 for(let n=0;n<12;n++)await Promise.resolve();
 enabled=false;release(safeAudit);
 assert.equal((await pending).status,'MANUAL_REVIEW_REQUIRED');
 assert.equal((await service.recover(scope)).status,'DISABLED');
});
