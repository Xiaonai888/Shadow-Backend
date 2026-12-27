import test from 'node:test';
import assert from 'node:assert/strict';
import {createProtectiveExitWorkerHook} from './protectiveExitWorkerHook.mjs';

const scope=Object.freeze({accountId:'12345678-1234-1234-1234-123456789abc',reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'});
const safeResult=status=>({status,researchOnly:true,executionAllowed:false,
  reservationAllowed:false,submitAllowed:false,releaseAllowed:false,retryAllowed:false});
const deferred=()=>{let resolve;const promise=new Promise(r=>resolve=r);return {promise,resolve};};
function fixture(overrides={}){
 let checks=0,stops=0;
 const driver={async inspect(){checks++;return safeResult('NO_ACTION_MONITOR_ONLY');},stop(){stops++;}};
 const opts={driver,scopeForTick:async()=>scope,enabled:()=>true,isolatedStaging:()=>true,
  trailingEnabled:()=>false,...overrides};
 return {hook:createProtectiveExitWorkerHook(opts),driver,stats:()=>({checks,stops})};
}
test('disabled by default and no provider reads',async()=>{
 let reads=0;const {hook}=fixture({enabled:()=>false,scopeForTick:async()=>{reads++;return scope;}});
 assert.equal((await hook.observe(1000)).status,'DISABLED');assert.equal(reads,0);
});
test('opt-in observation produces read-only diagnostic, never submission',async()=>{
 const {hook,stats}=fixture();const r=await hook.observe(1000);
 assert.deepEqual(r,safeResult('NO_ACTION_MONITOR_ONLY'));
 assert.equal(stats().checks,1);assert.deepEqual(hook.diagnostics(),{
  stopped:false,inFlight:false,attempted:1,completed:1,lastStatus:'NO_ACTION_MONITOR_ONLY',researchOnly:true,executionAllowed:false});
 assert.equal(hook.submit,undefined);assert.equal(hook.reserve,undefined);
});
test('scope is server owned and invalid scope never runs driver',async()=>{
 const {hook,stats}=fixture({scopeForTick:async()=>({...scope,symbol:'ETHUSDTX'})});
 assert.equal((await hook.observe(10)).status,'SCOPE_UNAVAILABLE');assert.equal(stats().checks,0);
});
test('invalid timestamp and trailing setting fail closed',async()=>{
 const {hook,stats}=fixture({trailingEnabled:()=> 'true'});
 assert.equal((await hook.observe(-1)).status,'INVALID_SCHEDULED_TIME');
 assert.equal((await hook.observe(10)).status,'INVALID_MODE');assert.equal(stats().checks,0);
});
test('concurrent observe suppressed and drain waits pending',async()=>{
 const gate=deferred();const {hook}=fixture({scopeForTick:()=>gate.promise});
 const first=hook.observe(1);
 assert.equal((await hook.observe(2)).status,'BUSY');
 const drained=hook.drain();gate.resolve(scope);
 assert.equal((await first).status,'NO_ACTION_MONITOR_ONLY');assert.equal((await drained).status,'DRAINED');
});
test('revoke during suspended read returns stopped and never calls driver',async()=>{
 const gate=deferred();const {hook,stats}=fixture({scopeForTick:()=>gate.promise});
 const pending=hook.observe(1);hook.revoke();gate.resolve(scope);
 assert.equal((await pending).status,'STOPPED');assert.deepEqual(stats(),{checks:0,stops:1});
 assert.equal((await hook.observe(2)).status,'DISABLED');await hook.drain();
});
test('malicious executable evidence is blocked',async()=>{
 const {hook}=fixture({driver:{async inspect(){return {...safeResult('NO_ACTION_MONITOR_ONLY'),executionAllowed:true};},stop(){}}});
 assert.equal((await hook.observe(1)).status,'INVALID_MONITOR_RESULT');
});
test('provider throw and switch failure do not leak details',async()=>{
 const {hook}=fixture({scopeForTick:async()=>{throw Error('private token');}});
 assert.equal((await hook.observe(1)).status,'MONITOR_UNAVAILABLE');
 const f=fixture({enabled:()=>{throw Error('secret');}});
 assert.equal((await f.hook.observe(1)).status,'DISABLED');
});
