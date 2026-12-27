import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectedExecutionRuntime} from './demoProtectedExecutionRuntime.mjs';
test('revocation after protected write blocks readback and retry',async()=>{
 let enabled=true,writes=0,reads=0;
 const runtime=createProtectedExecutionRuntime({enabled:()=>enabled,normalize:x=>x,review:async()=>true,write:async()=>{writes++;enabled=false;return {status:'WRITE_REPORTED',executionAllowed:false};},read:async()=>{reads++;throw Error('unexpected');}});
 const r=await runtime.run({});assert.equal(r.status,'RECONCILIATION_REQUIRED');assert.equal(r.executionAllowed,false);assert.equal(reads,0);enabled=true;assert.equal((await runtime.run({})).status,'RECONCILIATION_REQUIRED');assert.equal(writes,1);
});
