import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoRefreshScheduledRuntime} from './demoRefreshScheduledRuntime.mjs';
import {monitorDeadlineFixture} from './demoProtectiveMonitorDeadline.fixture.mjs';

test('invalid observation deadlines fail before any worker starts',()=>{
 for(const monitorTimeoutMs of [0,-1,60001,NaN,1.5,'1000',null,Infinity]){
  assert.throws(()=>createDemoRefreshScheduledRuntime({runtime:{},monitorTimeoutMs}),
   /INVALID_PROTECTIVE_RUNTIME_DEPENDENCIES/);
 }
});

test('disabled and default-off paths cannot acquire monitoring authority from deadline',async()=>{
 const f=monitorDeadlineFixture({observe:async()=>{throw Error('NOT_CALLED');}});
 // The deadline is not an authorization mechanism.
 assert.equal(typeof f.owner.start,'function');
 assert.equal(f.owner.protectiveStatus().executionAllowed,false);
 await f.owner.close();
});
