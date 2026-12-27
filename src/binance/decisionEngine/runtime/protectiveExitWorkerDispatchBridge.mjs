/**
 * Decorates one EXISTING research dispatch without creating or starting a worker.
 * Caller may inject `run` as the existing scheduler's dispatch. The original
 * dispatch result remains the source of the worker's status and failure signals.
 * The protective hook is diagnostics-only; it cannot authorize trading.
 */
const safe = status => Object.freeze({status,researchOnly:true,executionAllowed:false});
const successful = new Set(['COMPLETE']);

export function createProtectiveExitWorkerDispatchBridge({dispatch,hook,
  enabled=()=>false,isolatedStaging=()=>false}={}) {
  if(typeof dispatch!=='function'||typeof hook?.observe!=='function'||
     typeof hook?.revoke!=='function'||typeof hook?.drain!=='function'||
     typeof hook?.diagnostics!=='function'||typeof enabled!=='function'||
     typeof isolatedStaging!=='function')throw Error('INVALID_PROTECTIVE_DISPATCH_BRIDGE');
  let stopped=false,pending=null,primaryCount=0,observedCount=0,lastProtective='NOT_RUN';
  const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};

  const run=async scheduledTime=>{
    if(stopped)return 'DISABLED';
    // Preserve the main scheduler's behavior: one research dispatch at a time.
    if(pending)return 'BUSY';
    const operation=(async()=>{
      if(primaryCount<Number.MAX_SAFE_INTEGER)primaryCount++;
      // Deliberately preserve rejections: existing scheduler owns failure handling.
      const primary=await dispatch(scheduledTime);
      if(!active()||!successful.has(primary))return primary;
      try {
        const diagnostic=await hook.observe(scheduledTime);
        if(observedCount<Number.MAX_SAFE_INTEGER)observedCount++;
        lastProtective=typeof diagnostic?.status==='string'&&
          /^[A-Z_]{1,48}$/.test(diagnostic.status)?diagnostic.status:'INVALID_RESULT';
      } catch {lastProtective='HOOK_FAILED';}
      // A failed / slow monitoring observation MUST NOT change the research result.
      return primary;
    })();
    pending=operation;
    try{return await operation;}finally{if(pending===operation)pending=null;}
  };

  return Object.freeze({
    run,
    revoke(){
      stopped=true;
      try{hook.revoke();}catch{/* keep stopped */}
      return safe('STOP_REQUESTED');
    },
    async close(){
      stopped=true;
      try{hook.revoke();}catch{/* fail closed */}
      try{await pending;}catch{/* original dispatch error already observable */}
      try{await hook.drain();}catch{/* no restart */}
      return safe('DRAINED');
    },
    diagnostics(){return Object.freeze({stopped,inFlight:pending!==null,
      primaryCount,observedCount,lastProtective,researchOnly:true,executionAllowed:false});}
  });
}
