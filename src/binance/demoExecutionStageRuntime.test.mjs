import test from 'node:test';import assert from 'node:assert/strict';import {createExecutionStageRuntime as make} from './demoExecutionStageRuntime.mjs';
const safe={status:'ATOMIC_RESERVATION_VERIFIED_HELD',executionAllowed:false,retryAllowed:false,releaseAllowed:false};
test('default disabled',async()=>assert.equal((await make({fence:{stage:()=>assert.fail()}}).run({})).status,'DISABLED'));
test('review required',async()=>assert.equal((await make({enabled:()=>true,review:async()=>false,fence:{stage:()=>assert.fail()}}).run({})).status,'REVIEW_BLOCKED'));
test('held once',async()=>{let n=0;const r=make({enabled:()=>true,review:async()=>true,fence:{stage:async()=>{n++;return safe}}});assert.equal((await r.run({})).status,'HELD_FOR_REVIEW');assert.equal((await r.run({})).status,'RECONCILIATION_REQUIRED');assert.equal(n,1)});
test('unsafe result rejected',async()=>{const r=make({enabled:()=>true,review:async()=>true,fence:{stage:async()=>({...safe,executionAllowed:true})}});assert.equal((await r.run({})).status,'RECONCILIATION_REQUIRED')});
test('stop during review',async()=>{let on=true;const r=make({enabled:()=>on,review:async()=>{on=false;return true},fence:{stage:()=>assert.fail()}});assert.equal((await r.run({})).status,'REVIEW_BLOCKED')});
