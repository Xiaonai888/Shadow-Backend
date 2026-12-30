import {createDemoPolicyRefreshTick} from './demoPolicyRefreshTick.mjs';
import {createDemoScheduledResearchRuntime} from './demoScheduledResearchRuntime.mjs';
import {scheduledSlot,workerScheduleEnabled} from './demoWorkerSchedulePolicy.mjs';
import {createWorkerTick} from './workerTick.mjs';
import {workerEnabled} from './demoWorkerPolicy.mjs';

// One EXISTING authenticated research tick. Protective signal is diagnostic only.
const safeStatus=value=>typeof value==='string'&&/^[A-Z_]{1,48}$/.test(value)
 ?value:'INVALID_MONITOR_RESULT';
const safeSignal=(value,status)=>{
 if(!value||typeof value!=='object'||!['STOP_LOSS','TAKE_PROFIT'].includes(value.kind)||
   !['FIXED','TRAILING'].includes(value.origin)||
   status!==(value.origin==='FIXED'?'FIXED_SIGNAL_MANUAL_REVIEW':'TRAILING_SIGNAL_MANUAL_REVIEW')||
   value.researchOnly!==true||value.executionAllowed!==false||
   value.reservationAllowed!==false||value.submitAllowed!==false||
   value.releaseAllowed!==false||value.retryAllowed!==false)return null;
 // Scope stays inside the worker. Only non-executable signal type is reported.
 return Object.freeze({kind:value.kind,origin:value.origin,researchOnly:true,executionAllowed:false});
};
export function createDemoRefreshScheduledRuntime({
 runtime,env=process.env,clock=Date.now,setTimer,clearTimer,
 enabled=()=>false,protectiveHook=null,protectiveEnabled=()=>false,
 isolatedStaging=()=>false,monitorTimeoutMs=5000
}={}){
 if(typeof enabled!=='function'||typeof protectiveEnabled!=='function'||
    typeof isolatedStaging!=='function'||
    !Number.isSafeInteger(monitorTimeoutMs)||monitorTimeoutMs<1||monitorTimeoutMs>60000||
    (protectiveHook!==null&&!['observe','revoke','drain','diagnostics'].every(
      k=>typeof protectiveHook?.[k]==='function')))
   throw Error('INVALID_PROTECTIVE_RUNTIME_DEPENDENCIES');
 const tick=createDemoPolicyRefreshTick({runtime,authenticate:createWorkerTick({env,clock}),enabled:()=>workerEnabled(env)});
 let closed=false,closing=null,observationPending=null,observed=0,lastProtective='NOT_RUN',lastSignal=null;
 const allowed=()=>{
  try{return !closed&&protectiveHook!==null&&enabled()===true&&
   protectiveEnabled()===true&&isolatedStaging()===true&&workerScheduleEnabled(env)===true;}
  catch{return false;}
 };
 function revokeObservation(){
  lastSignal=null;
  if(protectiveHook!==null){try{protectiveHook.revoke();}catch{}}
 }
 async function host(request){
  const primary=await tick.handle(request);
  if(!allowed()||primary?.status!==200||
     primary.body?.status!=='RESEARCH_REPORT_READY'||
     primary.body?.researchOnly!==true||primary.body?.executionAllowed!==false)
   return primary;
  if(observationPending!==null){lastProtective='BUSY';return primary;}
  let slot;
  try{slot=scheduledSlot(clock());}catch{lastProtective='INVALID_CLOCK';return primary;}
  if(request?.body?.scheduledTime!==slot){lastProtective='SLOT_MISMATCH';return primary;}
  let candidateSignal=null;
  const operation=(async()=>{
   try{
    if(!allowed())return 'DISABLED';
    const diagnostic=await protectiveHook.observe(slot);
    if(!allowed())return 'REVOKED';
    if(diagnostic?.researchOnly!==true||diagnostic.executionAllowed!==false||
       diagnostic.reservationAllowed!==false||diagnostic.submitAllowed!==false||
       diagnostic.releaseAllowed!==false||diagnostic.retryAllowed!==false)
      return 'INVALID_MONITOR_RESULT';
    const status=safeStatus(diagnostic.status);
    candidateSignal=safeSignal(diagnostic.signal,status);
    return status;
   }catch{return 'MONITOR_UNAVAILABLE';}
  })();
  observationPending=operation;
  // Read-only monitoring must not hold the authenticated research tick hostage.
  // Do not clear in-flight state on timeout: the same monitor must never overlap.
  let timeoutHandle=null,timedOut=false;
  const deadline=new Promise(resolve=>{
    timeoutHandle=globalThis.setTimeout(()=>{timedOut=true;resolve('MONITOR_TIMEOUT');},monitorTimeoutMs);
  });
  try{
   const status=await Promise.race([operation,deadline]);
   lastProtective=status;
   lastSignal=!timedOut&&allowed()?candidateSignal:null;
   if(observed<Number.MAX_SAFE_INTEGER)observed++;
  }finally{
   if(timeoutHandle!==null)globalThis.clearTimeout(timeoutHandle);
   if(timedOut){
    // Attach the completion handler before returning; late results never
    // overwrite the timed-out status or re-enable a protective signal.
    void operation.then(()=>{if(observationPending===operation)observationPending=null;});
   }else if(observationPending===operation){observationPending=null;}
  }
  return primary;
 }
 const scheduler=createDemoScheduledResearchRuntime({host,env,clock,setTimer,clearTimer});
 return Object.freeze({
  host,
  start(){return !closed&&scheduler.start();},
  stop(){revokeObservation();return scheduler.stop();},
  status:scheduler.status,
  protectiveStatus(){return Object.freeze({observed,lastProtective,inFlight:observationPending!==null,
    enabled:allowed(),lastSignal:allowed()?lastSignal:null,researchOnly:true,executionAllowed:false});},
  close(){
   if(!closing){
    closed=true;
    revokeObservation();
    closing=Promise.all([
      tick.close(),scheduler.stop(),Promise.resolve(observationPending).then(()=>undefined),
      protectiveHook===null?Promise.resolve():Promise.resolve().then(()=>protectiveHook.drain())
    ]).then(()=>undefined);
   }
   return closing;
  }
 });
}
