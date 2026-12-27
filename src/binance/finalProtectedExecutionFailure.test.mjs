import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectedExecutionRuntime} from './demoProtectedExecutionRuntime.mjs';
test('protected write uncertainty remains held without exposing error',async()=>{
 let writes=0,reads=0;
 const runtime=createProtectedExecutionRuntime({enabled:()=>true,normalize:x=>x,review:async()=>true,write:async()=>{writes++;throw Error('private-fixture');},read:async()=>{reads++;}});
 const r=await runtime.run({});assert.deepEqual(r,{status:'RECONCILIATION_REQUIRED',executionAllowed:false,retryAllowed:false,releaseAllowed:false});assert.equal((await runtime.run({})).status,'RECONCILIATION_REQUIRED');assert.equal(writes,1);assert.equal(reads,0);
});
