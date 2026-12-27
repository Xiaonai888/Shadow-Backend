import test from 'node:test';import assert from 'node:assert/strict';import {EventEmitter} from 'node:events';
import {createDemoWorkerServiceLifecycle} from './demoWorkerServiceLifecycle.mjs';
test('signals and explicit close share one shutdown',async()=>{
 const signals=new EventEmitter();let closes=0,revokes=0;
 const s=createDemoWorkerServiceLifecycle({signals,startup:{start:async()=>true,close:async()=>{closes++;},revoke:()=>{revokes++;},status:()=>({})}});
 assert.equal(await s.start(),true);signals.emit('SIGTERM');signals.emit('SIGINT');await Promise.all([s.close(),s.close()]);assert.equal(closes,1);assert.equal(revokes,1);assert.equal(signals.listenerCount('SIGTERM'),0);assert.equal(await s.start(),false);
});
