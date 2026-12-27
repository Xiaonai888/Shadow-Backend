import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoWorkerScheduleLifecycle} from './demoWorkerScheduleLifecycle.mjs';
test('stop drains pending dispatch and invalidates old timer',async()=>{
 let tick,release,calls=0;
 const hold=new Promise(r=>release=r);
 const s=createDemoWorkerScheduleLifecycle({setTimer:f=>(tick=f,1),clearTimer:()=>{},dispatch:async()=>{calls++;await hold;return 'COMPLETE';}});
 assert.equal(s.start(),true);const old=tick;tick();await Promise.resolve();assert.equal(calls,1);
 const stop=s.stop();assert.equal(s.start(),false);old();release();await stop;assert.equal(s.start(),true);old();await Promise.resolve();assert.equal(calls,1);await s.stop();
});
