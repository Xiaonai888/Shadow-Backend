import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitWorkerDispatchBridge} from './protectiveExitWorkerDispatchBridge.mjs';
const safe={status:'NO_ACTION_MONITOR_ONLY',researchOnly:true,executionAllowed:false};
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function setup(opts={}){
 const log=[];
 const hook={async observe(time){log.push(['observe',time]);return safe;},revoke(){log.push(['revoke']);},async drain(){log.push(['drain']);},diagnostics(){return {}}};
 const dispatch=async time=>{log.push(['primary',time]);return 'COMPLETE';};
 return {log,bridge:createProtectiveExitWorkerDispatchBridge({dispatch,hook,
   enabled:()=>true,isolatedStaging:()=>true,...opts})};
}
test('one existing dispatch, then preview, original status preserved',async()=>{
 const {bridge,log}=setup();assert.equal(await bridge.run(123),'COMPLETE');
 assert.deepEqual(log,[['primary',123],['observe',123]]);
 assert.equal(bridge.diagnostics().observedCount,1);assert.equal(bridge.submit,undefined);
});
test('disabled or primary failure never calls optional monitor',async()=>{
 const a=setup({enabled:()=>false});assert.equal(await a.bridge.run(1),'COMPLETE');assert.deepEqual(a.log,[['primary',1]]);
 const b=setup({dispatch:async()=> 'BLOCKED'});assert.equal(await b.bridge.run(1),'BLOCKED');assert.deepEqual(b.log,[]);
});
test('monitor error never hides research tick status',async()=>{
 const a=setup({hook:{async observe(){throw Error('provider secret');},revoke(){},async drain(){},diagnostics(){}}});
 assert.equal(await a.bridge.run(1),'COMPLETE');assert.equal(a.bridge.diagnostics().lastProtective,'HOOK_FAILED');
});
test('main dispatch failure remains observable to existing scheduler',async()=>{
 const a=setup({dispatch:async()=>{throw Error('primary failure');}});
 await assert.rejects(a.bridge.run(1),/primary failure/);
});
test('one in-flight worker call only, close drains and prevents restart',async()=>{
 const gate=deferred();const a=setup({dispatch:()=>gate.promise});
 const first=a.bridge.run(10);assert.equal(await a.bridge.run(11),'BUSY');
 const closed=a.bridge.close();gate.resolve('COMPLETE');
 assert.equal(await first,'COMPLETE');assert.equal((await closed).status,'DRAINED');
 assert.equal(await a.bridge.run(12),'DISABLED');
 assert.equal(a.log.filter(x=>x[0]==='observe').length,0);
});
test('revoke idempotently denies new work and preserves no worker ownership',async()=>{
 const a=setup();a.bridge.revoke();assert.equal(await a.bridge.run(1),'DISABLED');
 await a.bridge.close();assert.equal(a.bridge.diagnostics().executionAllowed,false);
});
test('invalid dependencies rejected',()=>{
 assert.throws(()=>createProtectiveExitWorkerDispatchBridge({dispatch:()=>{}}),/INVALID_PROTECTIVE_DISPATCH_BRIDGE/);
});
