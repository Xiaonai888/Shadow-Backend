import test from 'node:test';
import assert from 'node:assert/strict';
import {deferred,flush,monitor,monitorDeadlineFixture} from './demoProtectiveMonitorDeadline.fixture.mjs';

test('hung protective observation times out without holding the primary research response',async()=>{
 const wait=deferred();const f=monitorDeadlineFixture({observe:()=>wait.promise});
 const response=await f.owner.host(f.request);
 assert.equal(response.status,200);assert.equal(response.body.status,'RESEARCH_REPORT_READY');
 assert.equal(f.calls.primary,1);assert.equal(f.calls.observed,1);
 assert.equal(f.owner.protectiveStatus().lastProtective,'MONITOR_TIMEOUT');
 assert.equal(f.owner.protectiveStatus().inFlight,true);
 assert.equal(f.owner.protectiveStatus().lastSignal,null);
 wait.resolve(monitor('NO_CANDIDATE'));await flush();
 assert.equal(f.owner.protectiveStatus().inFlight,false);
 assert.equal(f.owner.protectiveStatus().lastProtective,'MONITOR_TIMEOUT');
 await f.owner.close();
});

test('late protective rejection is consumed; expired monitor never changes status',async()=>{
 const wait=deferred();const f=monitorDeadlineFixture({observe:()=>wait.promise});
 await f.owner.host(f.request);
 wait.reject(Error('SENSITIVE_DB_ERROR'));await flush();
 assert.equal(f.owner.protectiveStatus().lastProtective,'MONITOR_TIMEOUT');
 assert.doesNotMatch(JSON.stringify(f.owner.protectiveStatus()),/SENSITIVE_DB_ERROR/);
 await f.owner.close();
});
