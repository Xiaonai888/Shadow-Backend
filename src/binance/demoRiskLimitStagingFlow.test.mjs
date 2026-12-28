import test from 'node:test';
import assert from 'node:assert/strict';
import {createLimitStagingFlow} from './demoRiskLimitStagingFlow.mjs';

const p={status:'BUDGET_MATCH_ONLY',executionAllowed:false,reservationCreated:false};
const held={status:'RECONCILIATION_REQUIRED',executionAllowed:false};
for(const [w,r,status] of [
 ['WRITE_REPORTED','MATCH_ONLY','STAGING_RESERVED_NOT_SUBMITTED'],
 ['WRITE_REPORTED','FAILED','RECONCILIATION_REQUIRED'],
 ['DENIED','MATCH_ONLY','RECONCILIATION_REQUIRED'],
])test(w+r,async()=>{
 let reads=0,writes=0;
 const flow=createLimitStagingFlow({enabled:()=>true,preflight:async()=>p,
  writer:async()=>{writes++;return {status:w,executionAllowed:false};},
  readback:async()=>{reads++;return {status:r,executionAllowed:false};}});
 assert.deepEqual(await flow({}),{status,executionAllowed:false});
 assert.deepEqual(await flow({}),held);
 assert.equal(writes,1);
 assert.equal(reads,w==='WRITE_REPORTED'?1:0);
});

test('rejected read-only preflight does not claim a write attempt',async()=>{
 let permitted=false,writes=0;
 const flow=createLimitStagingFlow({enabled:()=>true,
  preflight:async()=>permitted?p:{status:'DENIED',executionAllowed:false},
  writer:async()=>{writes++;return {status:'WRITE_REPORTED',executionAllowed:false};},
  readback:async()=>({status:'MATCH_ONLY',executionAllowed:false})});
 assert.equal((await flow({})).status,'PREFLIGHT_DENIED');
 assert.equal(writes,0);
 permitted=true;
 assert.equal((await flow({})).status,'STAGING_RESERVED_NOT_SUBMITTED');
 assert.equal(writes,1);
});

test('lost database response is held permanently by this runtime',async()=>{
 let writes=0;
 const flow=createLimitStagingFlow({enabled:()=>true,preflight:async()=>p,
  writer:async()=>{writes++;throw Error('timeout after commit');},
  readback:()=>assert.fail('no success readback after timeout')});
 assert.deepEqual(await flow({}),held);
 assert.deepEqual(await flow({}),held);
 assert.equal(writes,1);
});

test('switch revoked during readback cannot report a verified staging result',async()=>{
 let enabled=true;
 const flow=createLimitStagingFlow({enabled:()=>enabled,preflight:async()=>p,
  writer:async()=>({status:'WRITE_REPORTED',executionAllowed:false}),
  readback:async()=>{enabled=false;return {status:'MATCH_ONLY',executionAllowed:false};}});
 assert.deepEqual(await flow({}),held);
});

test('concurrent calls cannot reach writer twice',async()=>{
 let release,writes=0;
 const pause=new Promise(resolve=>{release=resolve;});
 const flow=createLimitStagingFlow({enabled:()=>true,preflight:async()=>p,
  writer:async()=>{writes++;await pause;return {status:'WRITE_REPORTED',executionAllowed:false};},
  readback:async()=>({status:'MATCH_ONLY',executionAllowed:false})});
 const first=flow({});
 assert.equal((await flow({})).status,'BUSY');
 release();
 assert.equal((await first).status,'STAGING_RESERVED_NOT_SUBMITTED');
 assert.deepEqual(await flow({}),held);
 assert.equal(writes,1);
});
