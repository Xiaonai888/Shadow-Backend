import test from 'node:test';
import assert from 'node:assert/strict';
import {createPositionFullFillStagingReview} from './positionFullFillStagingReview.mjs';
import {createPositionFullFillStagingBatch} from './positionFullFillStagingBatch.mjs';

const accountId = '11111111-1111-4111-8111-111111111111';
const reservationIds = ['shd_'+'a'.repeat(32), 'shd_'+'b'.repeat(32)];
const sql140Rows = [{installed:true,anon_execute:false,
  authenticated_execute:false,service_execute:true,partial_accepted:0,
  historical_partial_releases:0,full_fill_reservation_mismatches:0,
  audit_passed:true}];
const pass = {status:'ALL_FULL_FILLS_VERIFIED_READ_ONLY',checked:2,
  verified:2,allVerified:true,executionAllowed:false,safeToRelease:false};
const args = {accountId, reservationIds, sql140Rows};

test('default disabled performs zero reads', async () => {
  let calls = 0;
  const run = createPositionFullFillStagingReview({batch:async()=>{calls++;return pass;}});
  assert.equal((await run(args)).status,'DISABLED');
  assert.equal(calls,0);
});

test('requires SQL 140 evidence before invoking existing staging batch', async () => {
  let calls=0;
  const run = createPositionFullFillStagingReview({enabled:()=>true,
    batch:async()=>{calls++;return pass;}});
  for(const sql of [null,[],[{...sql140Rows[0],historical_partial_releases:1}]]){
    const result = await run({...args,sql140Rows:sql});
    assert.equal(result.status,'SQL_REVIEW_REQUIRED');
  }
  assert.equal(calls,0);
});

test('scoped integration with the existing batch is read-only and bounded', async () => {
  const calls=[];
  const readback = async scope=>{calls.push(scope);return {
    status:'FULL_FILL_VERIFIED_READ_ONLY',verified:true,
    executionAllowed:false,safeToRelease:false};};
  const batch = createPositionFullFillStagingBatch({enabled:()=>true,readback});
  const run = createPositionFullFillStagingReview({enabled:()=>true,batch});
  const result=await run(args);
  assert.equal(result.status,'STAGING_EVIDENCE_REVIEWED_READ_ONLY');
  assert.equal(result.readyForManualReview,true);
  assert.equal(result.requiresIndependentDatabaseVerification,true);
  assert.equal(result.executionAllowed,false);
  assert.equal(result.safeToRelease,false);
  assert.deepEqual(calls,reservationIds.map(reservationId=>({accountId,reservationId})));
});

test('partial, forged batch flags and wrong counts fail closed', async () => {
  const samples = [
    {...pass, verified:1}, {...pass, checked:1},
    {...pass, safeToRelease:true}, {...pass, executionAllowed:true},
    {...pass, allVerified:false}, {...pass,status:'RECONCILIATION_REQUIRED'}, null
  ];
  for(const sample of samples){
    const run=createPositionFullFillStagingReview({enabled:()=>true,batch:async()=>sample});
    assert.equal((await run(args)).status,'RECONCILIATION_REQUIRED');
  }
});

test('rejects duplicate and overlimit IDs before invoking batch', async () => {
  let calls=0;
  const run=createPositionFullFillStagingReview({enabled:()=>true,
    batch:async()=>{calls++;return pass;}});
  for(const ids of [[],[reservationIds[0],reservationIds[0]],
    Array.from({length:11},(_,i)=>'shd_'+i.toString(16).padStart(32,'0')),
    ['invalid']]) {
    assert.equal((await run({...args,reservationIds:ids})).status,'INVALID_SCOPE');
  }
  assert.equal(calls,0);
});

test('permission revoked in-flight denies and concurrent run is BUSY', async () => {
  let enabled=true, release;
  const barrier=new Promise(resolve=>{release=resolve;});
  const run=createPositionFullFillStagingReview({enabled:()=>enabled,
    batch:async()=>{await barrier;return pass;}});
  const first=run(args);
  assert.equal((await run(args)).status,'BUSY');
  enabled=false;
  release();
  assert.equal((await first).status,'DISABLED');
});

test('errors are sanitized, do not authorize releases or leak credentials', async () => {
  const run=createPositionFullFillStagingReview({enabled:()=>true,
    batch:async()=>{throw Error('SECRET_DATABASE_CONNECTION_STRING');}});
  const r=await run(args);
  assert.equal(r.status,'RECONCILIATION_REQUIRED');
  assert.equal(r.executionAllowed,false);
  assert.equal(r.safeToRelease,false);
  assert.ok(!JSON.stringify(r).includes('SECRET'));
});
