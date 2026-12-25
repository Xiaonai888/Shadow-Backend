import test from 'node:test';import assert from 'node:assert/strict';
import {fixture} from './demoWorkerLifecycleVerificationFixture.mjs';
test('launcher through real lifecycle starts once and drains on signal',async()=>{
 const f=fixture();const result=await f.launch();assert.equal(result.status,'RUNNING');assert.equal(result.executionAllowed,false);
 assert.equal(await f.service.start(),false);f.signals.emit('SIGTERM');await result.close();
 assert.equal(f.calls.filter(x=>x==='start').length,1);assert.equal(f.calls.filter(x=>x==='close').length,1);assert.ok(f.calls.indexOf('revoke')<f.calls.indexOf('close'));assert.equal(f.signals.listenerCount('SIGTERM'),0);assert.equal(f.service.status().state,'CLOSED');
});
