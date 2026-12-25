import test from 'node:test';
import assert from 'node:assert/strict';
import {createPositionFullFillStagingBatch} from './positionFullFillStagingBatch.mjs';
const accountId='11111111-1111-4111-8111-111111111111';
const ids=['shd_'+'a'.repeat(32),'shd_'+'b'.repeat(32)];
const ok={status:'FULL_FILL_VERIFIED_READ_ONLY',verified:true,executionAllowed:false,safeToRelease:false};

test('default OFF never calls injected reader',async()=>{
 let count=0;
 const batch=createPositionFullFillStagingBatch({readback:async()=>{count++;return ok;}});
 assert.equal((await batch({accountId,reservationIds:ids})).status,'DISABLED');
 assert.equal(count,0);
});

test('two exact SQL verifications produce read-only aggregate, never release',async()=>{
 const calls=[];
 const batch=createPositionFullFillStagingBatch({enabled:()=>true,readback:async args=>{calls.push(args);return ok;}});
 const result=await batch({accountId,reservationIds:ids});
 assert.deepEqual(result,{status:'ALL_FULL_FILLS_VERIFIED_READ_ONLY',checked:2,verified:2,
  allVerified:true,executionAllowed:false,safeToRelease:false});
 assert.deepEqual(calls,ids.map(reservationId=>({accountId,reservationId})));
});

test('one bad entry prevents successful aggregate',async()=>{
 let count=0;
 const batch=createPositionFullFillStagingBatch({enabled:()=>true,readback:async()=>++count===1?ok:{...ok,verified:false}});
 const result=await batch({accountId,reservationIds:ids});
 assert.equal(result.status,'RECONCILIATION_REQUIRED');
 assert.equal(result.verified,1);
 assert.equal(result.allVerified,false);
});

test('rejects duplicates, empty and over 10 ids before database',async()=>{
 let count=0;
 const batch=createPositionFullFillStagingBatch({enabled:()=>true,readback:async()=>{count++;return ok;}});
 for(const reservationIds of [[],[ids[0],ids[0]],Array.from({length:11},(_,i)=>'shd_'+i.toString(16).padStart(32,'0')),['wrong']]){
  assert.equal((await batch({accountId,reservationIds})).status,'INVALID_SCOPE');
 }
 assert.equal(count,0);
});

test('stage permission revoked mid-batch denies and stops further I/O',async()=>{
 let enabled=true, count=0;
 const batch=createPositionFullFillStagingBatch({enabled:()=>enabled,readback:async()=>{count++;enabled=false;return ok;}});
 assert.equal((await batch({accountId,reservationIds:ids})).status,'DISABLED');
 assert.equal(count,1);
});

test('reader exceptions fail closed; concurrency never double runs',async()=>{
 let release, calls=0;
 const barrier=new Promise(r=>{release=r;});
 const batch=createPositionFullFillStagingBatch({enabled:()=>true,readback:async()=>{calls++;await barrier;return ok;}});
 const first=batch({accountId,reservationIds:[ids[0]]});
 assert.equal((await batch({accountId,reservationIds:[ids[0]]})).status,'BUSY');
 release();
 assert.equal((await first).verified,1);
 assert.equal(calls,1);
 const thrown=createPositionFullFillStagingBatch({enabled:()=>true,readback:async()=>{throw Error('secret');}});
 const result=await thrown({accountId,reservationIds:[ids[0]]});
 assert.equal(result.status,'RECONCILIATION_REQUIRED');
 assert.equal(JSON.stringify(result).includes('secret'),false);
});
