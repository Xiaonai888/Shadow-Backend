/**
 * Optional read-only protective observation inside an EXISTING research tick.
 * No timers, process listeners, reservation, recovery or exchange submission.
 * Scope must come from a trusted backend provider, never a request or a job payload.
 */
import {normalizeProtectiveTickScope} from './protectiveExitTickBoundary.mjs';

const result = status => Object.freeze({status, researchOnly:true, executionAllowed:false,
  reservationAllowed:false, submitAllowed:false, releaseAllowed:false, retryAllowed:false});
const allowedResults = new Set([
  'NO_ACTION_MONITOR_ONLY','FIXED_SIGNAL_MANUAL_REVIEW','TRAILING_SIGNAL_MANUAL_REVIEW',
  'FIXED_EVIDENCE_UNAVAILABLE','FIXED_SCOPE_MISMATCH','TRAILING_EVIDENCE_UNAVAILABLE',
  'INVALID_SCOPE','DISABLED','BUSY','INVALID_MODE','ACCOUNT_SCOPE_BLOCKED',
  'ACCOUNT_CHANGED','CLOCK_UNAVAILABLE','EVIDENCE_EXPIRED','MONITOR_UNAVAILABLE',
]);

export function createProtectiveExitWorkerHook({driver,scopeForTick,enabled=()=>false,
  isolatedStaging=()=>false,trailingEnabled=()=>false}={}) {
  if(typeof driver?.inspect!=='function'||typeof driver?.stop!=='function'||
     typeof scopeForTick!=='function'||typeof enabled!=='function'||
     typeof isolatedStaging!=='function'||typeof trailingEnabled!=='function')
    throw Error('INVALID_PROTECTIVE_WORKER_HOOK');

  let stopped=false, pending=null, attempted=0, completed=0, lastStatus='NOT_RUN';
  const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
  const tally=status=>{lastStatus=status;return result(status);};
  return Object.freeze({
    observe(scheduledTime) {
      if(!active())return Promise.resolve(result('DISABLED'));
      if(pending)return Promise.resolve(result('BUSY'));
      if(!Number.isSafeInteger(scheduledTime)||scheduledTime<0)
        return Promise.resolve(result('INVALID_SCHEDULED_TIME'));
      if(attempted<Number.MAX_SAFE_INTEGER)attempted++;
      const operation=(async()=>{
        try {
          // No scope fields may be supplied by the scheduler's invocation.
          const raw=await scopeForTick(scheduledTime);
          if(!active())return tally('STOPPED');
          const scope=normalizeProtectiveTickScope(raw);
          if(!scope)return tally('SCOPE_UNAVAILABLE');
          const trailing=await trailingEnabled(scope);
          if(!active())return tally('STOPPED');
          if(typeof trailing!=='boolean')return tally('INVALID_MODE');
          const observation=await driver.inspect(scope,{trailingEnabled:trailing});
          if(!active())return tally('STOPPED');
          if(observation?.researchOnly!==true||observation.executionAllowed!==false||
             observation.reservationAllowed!==false||observation.submitAllowed!==false||
             observation.releaseAllowed!==false||observation.retryAllowed!==false||
             !allowedResults.has(observation.status))return tally('INVALID_MONITOR_RESULT');
          return tally(observation.status);
        } catch {return tally(stopped?'STOPPED':'MONITOR_UNAVAILABLE');}
        finally {if(completed<Number.MAX_SAFE_INTEGER)completed++;}
      })();
      pending=operation;
      void operation.finally(()=>{if(pending===operation)pending=null;});
      return operation;
    },
    revoke(){
      stopped=true;
      try{driver.stop();}catch{/* Never restore privilege after a stop failure. */}
      return result('STOP_REQUESTED');
    },
    async drain(){await pending;return result('DRAINED');},
    diagnostics(){return Object.freeze({stopped,inFlight:pending!==null,attempted,completed,
      lastStatus,researchOnly:true,executionAllowed:false});},
  });
}
