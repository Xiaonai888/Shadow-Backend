/** Read-only compatibility verifier; does not create a process or grant trading. */
const result=status=>Object.freeze({status,researchOnly:true,executionAllowed:false,
  reservationAllowed:false,submitAllowed:false,releaseAllowed:false,retryAllowed:false});
const FORBIDDEN=['submit','reserve','release','buy','sell','execute','restart','startWorker','schedule'];
export function verifyProtectiveExitWorkerEntrypoint({entrypoint,owner,hook,monitor,mode,executionAllowed}={}) {
  if(mode!=='SPOT_DEMO'||executionAllowed!==false)return result('UNSAFE_WORKER_MODE');
  // The existing entrypoint owns the sole process, scheduler and lifecycle.
  if(!['start','close','status'].every(k=>typeof entrypoint?.[k]==='function'))return result('ENTRYPOINT_NOT_READY');
  if(!['start','close','revoke','status'].every(k=>typeof owner?.[k]==='function'))return result('OWNER_NOT_READY');
  if(!['observe','revoke','drain','diagnostics'].every(k=>typeof hook?.[k]==='function'))return result('HOOK_NOT_READY');
  if(!['inspect','stop','diagnostics'].every(k=>typeof monitor?.[k]==='function'))return result('MONITOR_NOT_READY');
  for(const item of [entrypoint,owner,hook,monitor]){
    if(FORBIDDEN.some(name=>typeof item?.[name]==='function'))return result('EXECUTION_CAPABILITY_PRESENT');
  }
  try {
    const state=owner.status();const h=hook.diagnostics();const m=monitor.diagnostics();
    if(state?.executionAllowed!==false||h?.executionAllowed!==false||
       h?.researchOnly!==true||m?.executionAllowed!==false||m?.researchOnly!==true)
      return result('DIAGNOSTICS_UNSAFE');
  } catch{return result('DIAGNOSTICS_UNAVAILABLE');}
  // Compatibility only, never authorization to start or trade.
  return result('MANUAL_WIRING_REVIEW_REQUIRED');
}
