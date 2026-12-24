import test from 'node:test';
import assert from 'node:assert/strict';
import {assertRecoveryReleaseInvariant} from './recoveryReleaseInvariant.mjs';

const ready = {exchangeStatus:'FILLED',evidence:{status:'EVIDENCE_COMPLETE_REQUIRES_LEDGER_VERIFICATION',safeToRelease:false,executionAllowed:false},accounting:{status:'ACCOUNTED'},ingestion:{status:'RECORDED'},positionVerification:{status:'VERIFIED'}};
test('verified evidence cannot independently release',()=>{
  const result=assertRecoveryReleaseInvariant(ready);
  assert.equal(result.status,'DATABASE_ATOMIC_RELEASE_STILL_REQUIRED');
  assert.equal(result.safeToRelease,false);assert.equal(result.executionAllowed,false);
});
for(const state of ['NEW','PARTIALLY_FILLED','UNKNOWN','TIMEOUT','SUBMISSION_UNCERTAIN'])test(`${state} cannot release`,()=>{
  assert.equal(assertRecoveryReleaseInvariant({...ready,exchangeStatus:state}).status,'EXCHANGE_NOT_TERMINAL');
});
for(const key of ['accounting','ingestion','positionVerification'])test(`${key} failure blocks release`,()=>{
  const result=assertRecoveryReleaseInvariant({...ready,[key]:{status:'FAILED'}});
  assert.equal(result.safeToRelease,false);
  assert.notEqual(result.status,'DATABASE_ATOMIC_RELEASE_STILL_REQUIRED');
});
test('partial terminal fill blocks release',()=>assert.equal(assertRecoveryReleaseInvariant({...ready,evidence:{status:'TERMINAL_PARTIAL_REQUIRES_REVIEW',safeToRelease:false,executionAllowed:false}}).status,'EVIDENCE_NOT_COMPLETE'));
