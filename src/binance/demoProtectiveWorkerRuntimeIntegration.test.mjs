import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {createDemoScheduledResearchRuntime} from './demoScheduledResearchRuntime.mjs';
import {createDemoRefreshScheduledRuntime} from './demoRefreshScheduledRuntime.mjs';
const deferred=()=>{let resolve,reject;const promise=new Promise((a,b)=>{resolve=a;reject=b;});return {promise,resolve,reject};};
const flush=async()=>{for(let n=0;n<4;n++)await new Promise(r=>setImmediate(r));};
const safe={researchOnly:true,executionAllowed:false};
const monitorStatus=status=>({status,...safe,reservationAllowed:false,submitAllowed:false,releaseAllowed:false,retryAllowed:false});
const env=()=>({SHADOW_BINANCE_WORKER_ENABLED:'true',SHADOW_BINANCE_DEMO_ENABLED:'true',SHADOW_BINANCE_SCHEDULE_ENABLED:'true',SHADOW_BINANCE_WORKER_SECRET:Buffer.alloc(32,7).toString('base64')});
function setup({active=true,isolated=true,hook=true,refreshStatus='READY',researchStatus='RESEARCH_REPORT_READY',requestClock=1800000000000,observation,refresh}={}){
 let now=requestClock,callback=null,timerCount=0,cleared=0,primaryCount=0,refreshCount=0,revoked=0,drained=0;
 const inspections=[];
 const safetyHook=hook?{async observe(slot){inspections.push(slot);return observation?observation(slot):monitorStatus('NO_ACTION_MONITOR_ONLY');},revoke(){revoked++;},async drain(){drained++;},diagnostics(){return {researchOnly:true,executionAllowed:false}}}:null;
 const runtime={async refreshPolicy(){refreshCount++;return refresh?refresh():{status:refreshStatus,...safe};},async host(){primaryCount++;return {status:200,body:{status:researchStatus,...safe}};},revokePolicy(){},async close(){}};
 const owner=createDemoRefreshScheduledRuntime({runtime,env:env(),clock:()=>now,enabled:()=>true,protectiveHook:safetyHook,protectiveEnabled:()=>active,isolatedStaging:()=>isolated,setTimer(cb){callback=cb;timerCount++;return {unref(){}};},clearTimer(){callback=null;cleared++;}});
 return {owner,safetyHook,inspections,fire:async()=>{assert.ok(callback);callback();await flush();},request:slot=>({method:'POST',authorization:`Bearer ${env().SHADOW_BINANCE_WORKER_SECRET}`,body:{mode:'SPOT_DEMO',scheduledTime:slot}}),setClock:value=>{now=value;},get calls(){return {timerCount,cleared,primaryCount,refreshCount,revoked,drained};}};
}
test('existing scheduler delivers COMPLETE into lifecycle diagnostic rather than INVALID_DISPATCH_RESULT',async()=>{
 const callbacks=[];const owner=createDemoScheduledResearchRuntime({env:env(),clock:()=>1800000000000,host:async()=>({status:200,body:{status:'RESEARCH_REPORT_READY',...safe}}),setTimer:cb=>{callbacks.push(cb);return 1;},clearTimer:()=>{}});
 assert.equal(owner.start(),true);callbacks[0]();await flush();assert.equal(owner.status().lastStatus,'COMPLETE');assert.equal(owner.diagnostics().lastOutcome,'COMPLETE');assert.equal(owner.diagnostics().failedTicks,0);await owner.stop();
});
test('nonready primary status retains existing failure accounting, no trade',async()=>{
 const callbacks=[];const owner=createDemoScheduledResearchRuntime({env:env(),clock:()=>1800000000000,host:async()=>({status:503,body:{status:'PREVIEW_BLOCKED',...safe}}),setTimer:cb=>{callbacks.push(cb);return 1;},clearTimer:()=>{}});
 assert.equal(owner.start(),true);callbacks[0]();await flush();assert.equal(owner.status().lastStatus,'NOT_COMPLETED');assert.equal(owner.diagnostics().lastOutcome,'NOT_COMPLETED');assert.equal(owner.diagnostics().failedTicks,1);await owner.stop();
});
test('default no hook leaves single existing timer and research-only outcome',async()=>{
 const f=setup({hook:false});assert.equal(f.owner.start(),true);await f.fire();assert.deepEqual(f.calls,{timerCount:1,cleared:0,primaryCount:1,refreshCount:1,revoked:0,drained:0});assert.equal(f.owner.status().lastStatus,'COMPLETE');assert.equal(f.owner.protectiveStatus().lastProtective,'NOT_RUN');assert.equal(f.owner.protectiveStatus().executionAllowed,false);await f.owner.close();assert.equal(f.calls.cleared,1);
});
test('one optional monitoring observation follows authenticated, successful research',async()=>{
 const f=setup();assert.equal(f.owner.start(),true);await f.fire();assert.deepEqual(f.inspections,[1800000000000]);assert.equal(f.calls.primaryCount,1);assert.equal(f.calls.timerCount,1);assert.equal(f.owner.status().lastStatus,'COMPLETE');assert.equal(f.owner.protectiveStatus().lastProtective,'NO_ACTION_MONITOR_ONLY');await f.owner.close();assert.equal(f.calls.revoked,1);assert.equal(f.calls.drained,1);
});
test('both explicit gates must be true; research still completes',async()=>{
 for(const config of [{active:false},{isolated:false}]){const f=setup(config);assert.equal(f.owner.start(),true);await f.fire();assert.equal(f.calls.primaryCount,1);assert.deepEqual(f.inspections,[]);assert.equal(f.owner.status().lastStatus,'COMPLETE');await f.owner.close();}
});
test('primary policy failure cannot trigger observation',async()=>{
 const f=setup({refreshStatus:'UNAVAILABLE'});assert.equal(f.owner.start(),true);await f.fire();assert.equal(f.calls.primaryCount,0);assert.deepEqual(f.inspections,[]);assert.equal(f.owner.status().lastStatus,'NOT_COMPLETED');await f.owner.close();
});
test('primary research blocked cannot trigger observation',async()=>{
 const f=setup({researchStatus:'PREVIEW_BLOCKED'});assert.equal(f.owner.start(),true);await f.fire();assert.equal(f.calls.primaryCount,1);assert.deepEqual(f.inspections,[]);assert.equal(f.owner.status().lastStatus,'NOT_COMPLETED');await f.owner.close();
});
test('a monitor exception never changes research outcome or leaks secret',async()=>{
 const f=setup({observation:()=>{throw Error('SECRET_EXCHANGE_TOKEN');}});assert.equal(f.owner.start(),true);await f.fire();assert.equal(f.owner.status().lastStatus,'COMPLETE');assert.equal(f.owner.protectiveStatus().lastProtective,'MONITOR_UNAVAILABLE');assert.doesNotMatch(JSON.stringify(f.owner.protectiveStatus()),/SECRET_EXCHANGE_TOKEN/);await f.owner.close();
});
test('malicious monitor result can never become permission to execute',async()=>{
 const f=setup({observation:async()=>({...monitorStatus('TRAILING_SIGNAL_MANUAL_REVIEW'),executionAllowed:true})});assert.equal(f.owner.start(),true);await f.fire();assert.equal(f.owner.status().lastStatus,'COMPLETE');assert.equal(f.owner.protectiveStatus().lastProtective,'INVALID_MONITOR_RESULT');assert.equal(f.owner.protectiveStatus().executionAllowed,false);await f.owner.close();
});
test('old authenticated primary tick is insufficient when server slot has moved',async()=>{
 const f=setup();const slot=1800000000000;f.setClock(slot+300000);const response=await f.owner.host(f.request(slot));assert.equal(response.status,200);assert.equal(response.body.status,'RESEARCH_REPORT_READY');assert.deepEqual(f.inspections,[]);assert.equal(f.owner.protectiveStatus().lastProtective,'SLOT_MISMATCH');await f.owner.close();
});
test('unauthorized request causes no primary work or monitoring',async()=>{
 const f=setup();const request=f.request(1800000000000);request.authorization='Bearer wrong';const response=await f.owner.host(request);assert.equal(response.status,401);assert.equal(f.calls.primaryCount,0);assert.deepEqual(f.inspections,[]);await f.owner.close();
});
test('shutdown revokes monitor immediately and drains in-flight observation',async()=>{
 const blocked=deferred();const f=setup({observation:()=>blocked.promise});assert.equal(f.owner.start(),true);f.owner.status();const pending=f.owner.host(f.request(1800000000000));await flush();assert.equal(f.owner.protectiveStatus().inFlight,true);const closed=f.owner.close();assert.equal(f.calls.revoked,1);let done=false;void closed.then(()=>{done=true;});await flush();assert.equal(done,false);blocked.resolve(monitorStatus('NO_ACTION_MONITOR_ONLY'));assert.equal((await pending).body.status,'RESEARCH_REPORT_READY');await closed;assert.equal(f.calls.drained,1);assert.equal(f.owner.start(),false);assert.equal(f.owner.protectiveStatus().executionAllowed,false);
});
test('stop revokes optional observer but research remains existing worker',async()=>{
 const f=setup();assert.equal(f.owner.start(),true);await f.owner.stop();assert.equal(f.calls.revoked,1);assert.equal(f.calls.cleared,1);await f.owner.close();assert.equal(f.calls.revoked,2);
});
test('invalid injected dependencies fail closed before worker schedule construction',()=>{
 assert.throws(()=>createDemoRefreshScheduledRuntime({runtime:{},protectiveHook:{observe(){}}}),/INVALID_PROTECTIVE_RUNTIME_DEPENDENCIES/);assert.throws(()=>createDemoRefreshScheduledRuntime({runtime:{},protectiveEnabled:'true'}),/INVALID_PROTECTIVE_RUNTIME_DEPENDENCIES/);
});
test('production entrypoint assembly forwards optional hook to one existing policy runtime',()=>{
 const source=readFileSync(new URL('./demoDatabaseWorkerEntrypointAssembly.mjs',import.meta.url),'utf8');
 assert.match(source,/assembleRuntime:\s*runtimeOptions\s*=>\s*assembleDemoDatabasePolicyRuntime/);
 assert.equal((source.match(/\bassembleDemoDatabasePolicyRuntime\s*\(/g)||[]).length,1);
 assert.match(source,/protectiveHook:\s*sellHook\s*\?\?\s*protectiveHook/);
 assert.match(source,/protectiveEnabled:\s*sellHook\s*\?\s*sellActive\s*:\s*protectiveEnabled/);
 assert.match(source,/isolatedStaging:\s*sellHook\s*\?\s*sellActive\s*:\s*isolatedStaging/);
 assert.match(source,/protectiveEnabled\(\)===true\s*&&\s*isolatedStaging\(\)===true\s*&&\s*protectiveSellEnabled\(\)===true\s*&&\s*protectiveSellIsolatedStaging\(\)===true/);
 assert.doesNotMatch(source,/createProtectiveExitWorkerLifecycleComposition|createDemoWorkerScheduleLifecycle/);
});
