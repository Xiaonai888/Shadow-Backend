import test from 'node:test';import assert from 'node:assert/strict';import {createDurableStagingRuntime as make} from './demoDurableStagingRuntime.mjs';
test('default disabled',async()=>assert.equal((await make({})({})).status,'DISABLED'));
test('restart with pending never invokes coordinator',async()=>{let calls=0;const r=make({enabled:()=>true,pending:async()=> 'HELD',coordinator:async()=>calls++});assert.equal((await r({})).status,'RECONCILIATION_REQUIRED');assert.equal(calls,0);});
test('ambiguous write never retries in same process',async()=>{let calls=0;const r=make({enabled:()=>true,pending:async()=> 'CLEAR',coordinator:async()=>{calls++;throw Error();}});await r({});await r({});assert.equal(calls,1);});
test('confirmed hold remains non executable',async()=>{const r=make({enabled:()=>true,pending:async()=> 'CLEAR',coordinator:async()=>({status:'HELD_FOR_REVIEW',executionAllowed:false})});assert.deepEqual(await r({}),{status:'HELD_FOR_REVIEW',executionAllowed:false});});
