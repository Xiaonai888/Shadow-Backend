/** Read-only final drain assertion after close() has resolved. No runtime writes. */
const result=status=>Object.freeze({status,researchOnly:true,executionAllowed:false,
  submitAllowed:false,reservationAllowed:false,releaseAllowed:false,retryAllowed:false});
const integer=n=>Number.isSafeInteger(n)&&n>=0;
export function assessProtectiveExitWorkerDrain(snapshot){
  if(!snapshot||typeof snapshot!=='object'||Array.isArray(snapshot))return result('AUDIT_INPUT_INVALID');
  const {schedule,protective,hook,stopped,researchOnly,executionAllowed}=snapshot;
  if(researchOnly!==true||executionAllowed!==false||stopped!==true||
     schedule?.researchOnly!==true||schedule?.executionAllowed!==false||
     protective?.researchOnly!==true||protective?.executionAllowed!==false||
     hook?.researchOnly!==true||hook?.executionAllowed!==false)
    return result('AUDIT_BOUNDARY_INVALID');
  if(!integer(schedule.failedTicks)||!integer(protective.primaryCount)||
     !integer(protective.observedCount)||!integer(hook.attempted)||
     !integer(hook.completed)||hook.completed>hook.attempted||
     protective.observedCount>protective.primaryCount)
    return result('AUDIT_COUNTERS_INVALID');
  if(schedule.running!==false||schedule.inFlight!==false||
     protective.inFlight!==false||protective.stopped!==true||
     hook.inFlight!==false||hook.stopped!==true)
    return result('DRAIN_NOT_CONFIRMED');
  // A drained worker is NOT approved to run again; this never issues restart.
  return result('DRAIN_CONFIRMED_RESEARCH_ONLY');
}
