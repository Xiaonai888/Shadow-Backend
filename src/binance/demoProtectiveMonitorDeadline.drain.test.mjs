import test from 'node:test';
import assert from 'node:assert/strict';
import {deferred,flush,monitor,monitorDeadlineFixture} from './demoProtectiveMonitorDeadline.fixture.mjs';

test('after deadline the shutdown still revokes and drains the original in-flight read',async()=>{
 const wait=deferred();const f=monitorDeadlineFixture({observe:()=>wait.promise});
 await f.owner.host(f.request);
 const closing=f.owner.close();let done=false;
 void closing.then(()=>{done=true;});await flush();
 assert.equal(done,false);assert.equal(f.calls.revoked,1);
 wait.resolve(monitor('RECOVERY_LOOKUP_REQUIRED'));
 await closing;assert.equal(f.calls.drained,1);
 assert.equal(f.owner.protectiveStatus().lastSignal,null);
 assert.equal(f.owner.protectiveStatus().executionAllowed,false);
});

test('normal fast protective result remains synchronous and diagnostics-only',async()=>{
 const f=monitorDeadlineFixture({observe:async()=>monitor('NO_CANDIDATE')});
 await f.owner.host(f.request);
 assert.equal(f.owner.protectiveStatus().lastProtective,'NO_CANDIDATE');
 assert.equal(f.owner.protectiveStatus().inFlight,false);
 await f.owner.close();
});
