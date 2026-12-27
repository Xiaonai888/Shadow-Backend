/**
 * Additive, explicit selection point for a future reviewed replacement of the
 * existing demoDatabaseWorkerEntrypointAssembly. It creates ONE runtime only.
 * No process starts, scheduler creation, provider IO, or exchange execution.
 *
 * Protective monitoring uses an existing research dispatch + read-only hook.
 * The standalone protective lifecycle composition from Batch 07 must NOT be
 * mounted beside the existing owner: doing so creates a second scheduler.
 */
const denied = status => Object.freeze({status, researchOnly:true,executionAllowed:false,
  reservationAllowed:false,submitAllowed:false,releaseAllowed:false,retryAllowed:false});
const validRuntime = runtime => ['start','close','status','revokePolicy'].every(k => typeof runtime?.[k] === 'function');

export function createProtectiveExitWorkerEntrypointSelector({
  primaryAssembly, protectiveAssembly, enabled=()=>false,
  isolatedStaging=()=>false, verify=()=>false
}={}) {
  if(typeof primaryAssembly!=='function'||typeof protectiveAssembly!=='function'||
     typeof enabled!=='function'||typeof isolatedStaging!=='function'||typeof verify!=='function')
    throw Error('INVALID_WORKER_SELECTOR_DEPENDENCIES');
  let attempted=false, selected='NOT_ASSEMBLED';
  const allowed=()=>{try{return enabled()===true&&isolatedStaging()===true&&verify()===true;}catch{return false;}};
  return Object.freeze({
    assemble(options={}) {
      if(attempted)throw Error('WORKER_ALREADY_ASSEMBLED');
      attempted=true;
      // No fallback to a second runtime if the first assembly throws or is invalid.
      if(options?.mode!=='SPOT_DEMO'||options?.executionAllowed!==false)throw Error('UNSAFE_RUNTIME_CONFIG');
      const protective=allowed();
      selected=protective?'PROTECTIVE_STAGING':'RESEARCH_ONLY';
      const runtime=(protective?protectiveAssembly:primaryAssembly)(options);
      if(!validRuntime(runtime))throw Error('INVALID_WORKER_RUNTIME');
      return runtime;
    },
    status(){return denied(selected);}
  });
}
