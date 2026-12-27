import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {createProtectiveExitWorkerLifecycleComposition as create} from './protectiveExitWorkerLifecycleComposition.mjs';
import {assessProtectiveExitWorkerDrain} from './protectiveExitWorkerDrainAudit.mjs';
const defer=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(overrides={}){
 const signals=new EventEmitter();const calls=[];const callbacks=[];let cleared=0;
 const hook={async observe(t){calls.push(['observe',t]);return {status:'NO_ACTION_MONITOR_ONLY'};},revoke(){calls.push(['revoke']);},async drain(){calls.push(['drain']);},diagnostics(){return {attempted:0,completed:0,stopped:true,inFlight:false,researchOnly:true,executionAllowed:false}}};
 const args={dispatch:async t=>{calls.push(['dispatch',t]);return 'COMPLETE';},hook,
   enabled:()=>true,isolatedStaging:()=>true,clock:()=>600001,
   setTimer:cb=>{callbacks.push(cb);return {unref(){}};},clearTimer:()=>{cleared++;},signals,...overrides};
 const service=create(args);return {service,signals,calls,callbacks,clears:()=>cleared};
}
async function settle(){await new Promise(r=>setImmediate(r));await new Promise(r=>setImmediate(r));}
test('disabled default prevents timer and any work',async()=>{
 const x=fixture({enabled:()=>false});assert.equal(await x.service.start(),false);
 assert.equal(x.callbacks.length,0);assert.equal(x.signals.listenerCount('SIGTERM'),0);
 assert.equal(x.service.contract().executionAllowed,false);
});
test('one original timer, slot is server sourced, original result remains',async()=>{
 const x=fixture();assert.equal(await x.service.start(),true);assert.equal(x.callbacks.length,1);
 x.callbacks[0]();await settle();
 assert.deepEqual(x.calls.filter(c=>c[0]==='dispatch'),[['dispatch',600000]]);
 assert.deepEqual(x.calls.filter(c=>c[0]==='observe'),[['observe',600000]]);
 assert.equal(x.service.diagnostics().schedule.lastOutcome,'COMPLETE');
 assert.equal(x.service.diagnostics().protective.observedCount,1);
 await x.service.close();assert.equal(x.clears(),1);
});
test('primary BLOCKED never runs optional protection; failure is preserved',async()=>{
 const x=fixture({dispatch:async()=> 'BLOCKED'});await x.service.start();x.callbacks[0]();await settle();
 assert.equal(x.service.diagnostics().schedule.lastOutcome,'BLOCKED');
 assert.equal(x.service.diagnostics().protective.observedCount,0);await x.service.close();
});
test('SIGTERM while primary in flight revokes, drains and forbids restart',async()=>{
 const g=defer();const x=fixture({dispatch:()=>g.promise});assert.equal(await x.service.start(),true);
 x.callbacks[0]();await settle();assert.equal(x.service.diagnostics().schedule.inFlight,true);
 x.signals.emit('SIGTERM');assert.equal(x.service.diagnostics().protective.stopped,true);
 let closed=false;const closing=x.service.close().then(()=>{closed=true;});await settle();assert.equal(closed,false);
 g.resolve('COMPLETE');await closing;
 assert.equal(x.calls.some(c=>c[0]==='observe'),false);assert.equal(await x.service.start(),false);
 assert.equal(x.signals.listenerCount('SIGTERM'),0);
 assert.equal(x.signals.listenerCount('SIGINT'),0);
 assert.equal(assessProtectiveExitWorkerDrain(x.service.diagnostics()).status,'DRAIN_CONFIRMED_RESEARCH_ONLY');
});
test('scheduler single flight blocks overlapping timer ticks',async()=>{
 const g=defer();let n=0;const x=fixture({dispatch:()=>{n++;return g.promise;}});
 await x.service.start();x.callbacks[0]();await settle();x.callbacks[0]();await settle();
 assert.equal(n,1);g.resolve('COMPLETE');await settle();await x.service.close();
});
test('invalid clock does not execute primary; status blocked',async()=>{
 const x=fixture({clock:()=>NaN});await x.service.start();x.callbacks[0]();await settle();
 assert.equal(x.service.diagnostics().schedule.lastOutcome,'BLOCKED');
 assert.equal(x.calls.some(c=>c[0]==='dispatch'),false);await x.service.close();
});
test('invalid dependencies fail closed',()=>{
 assert.throws(()=>create({dispatch:()=>{}}),/INVALID_PROTECTIVE_WORKER_COMPOSITION/);
});
