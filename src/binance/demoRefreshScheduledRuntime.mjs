import {createDemoPolicyRefreshTick} from './demoPolicyRefreshTick.mjs';
import {createDemoScheduledResearchRuntime} from './demoScheduledResearchRuntime.mjs';
import {scheduledSlot,workerScheduleEnabled} from './demoWorkerSchedulePolicy.mjs';
import {createWorkerTick} from './workerTick.mjs';
import {workerEnabled} from './demoWorkerPolicy.mjs';

// Opt-in observation is a decorator on the EXISTING authenticated host. No
// second scheduler, process, listener, order action, SQL write, or trading API.
const safeStatus=value=>typeof value==='string'&&/^[A-Z_]{1,48}$/.test(value)
 ?value:'INVALID_MONITOR_RESULT';
export function createDemoRefreshScheduledRuntime({
 runtime,env=process.env,clock=Date.now,setTimer,clearTimer,
 enabled=()=>false,protectiveHook=null,protectiveEnabled=()=>false,
 isolatedStaging=()=>false
}={}){
 if(typeof enabled!=='function'||typeof protectiveEnabled!=='function'||
    typeof isolatedStaging!=='function'||
    (protectiveHook!==null&&!['observe','revoke','drain','diagnostics'].every(
      k=>typeof protectiveHook?.[k]==='function')))
   throw Error('INVALID_PROTECTIVE_RUNTIME_DEPENDENCIES');
 const tick=createDemoPolicyRefreshTick({runtime,authenticate:createWorkerTick({env,clock}),enabled:()=>workerEnabled(env)});
 let closed=false,closing=null,observationPending=null,observed=0,lastProtective='NOT_RUN';
 const allowed=()=>{
  try{return !closed&&protectiveHook!==null&&enabled()===true&&
   protectiveEnabled()===true&&isolatedStaging()===true&&workerScheduleEnabled(env)===true;}
  catch{return false;}
 };
 function revokeObservation(){if(protectiveHook!==null){try{protectiveHook.revoke();}catch{/* Never grant access on failure. */}}}
 async function host(request){
  // Exactly the preexisting, authenticated policy-refresh + research host.
  const primary=await tick.handle(request);
  if(!allowed()||primary?.status!==200||
     primary.body?.status!=='RESEARCH_REPORT_READY'||
     primary.body?.researchOnly!==true||primary.body?.executionAllowed!==false)
   return primary;
  if(observationPending!==null){lastProtective='BUSY';return primary;}
  let slot;
  try{slot=scheduledSlot(clock());}catch{lastProtective='INVALID_CLOCK';return primary;}
  // The request's time is NOT authority for monitoring; it must exactly match
  // the trusted, local scheduled slot (and the primary request was authenticated).
  if(request?.body?.scheduledTime!==slot){lastProtective='SLOT_MISMATCH';return primary;}
  const operation=(async()=>{
   try{
    if(!allowed())return 'DISABLED';
    const diagnostic=await protectiveHook.observe(slot);
    if(!allowed())return 'REVOKED';
    if(diagnostic?.researchOnly!==true||diagnostic.executionAllowed!==false||
       diagnostic.reservationAllowed!==false||diagnostic.submitAllowed!==false||
       diagnostic.releaseAllowed!==false||diagnostic.retryAllowed!==false)
      return 'INVALID_MONITOR_RESULT';
    return safeStatus(diagnostic.status);
   }catch{return 'MONITOR_UNAVAILABLE';}
  })();
  observationPending=operation;
  try{lastProtective=await operation;if(observed<Number.MAX_SAFE_INTEGER)observed++;}
  finally{if(observationPending===operation)observationPending=null;}
  // Diagnostic values never change the primary research response.
  return primary;
 }
 const scheduler=createDemoScheduledResearchRuntime({host,env,clock,setTimer,clearTimer});
 return Object.freeze({
  host,
  start(){return !closed&&scheduler.start();},
  stop(){revokeObservation();return scheduler.stop();},
  status:scheduler.status,
  protectiveStatus(){return Object.freeze({observed,lastProtective,inFlight:observationPending!==null,
    enabled:allowed(),researchOnly:true,executionAllowed:false});},
  close(){
   if(!closing){
    closed=true;
    revokeObservation();
    closing=Promise.all([
      tick.close(),scheduler.stop(),
      Promise.resolve(observationPending).then(()=>undefined),
      protectiveHook===null?Promise.resolve():Promise.resolve().then(()=>protectiveHook.drain())
    ]).then(()=>undefined);
   }
   return closing;
  }
 });
}
