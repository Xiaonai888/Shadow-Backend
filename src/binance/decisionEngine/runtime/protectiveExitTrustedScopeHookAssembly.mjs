/**
 * Single opt-in non-executing protective hook to inject into the existing worker.
 * Builds NO scheduler, owner, service, timers, signal handlers or order path.
 * Trusted fixed monitor and SQL snapshot reader are constructed by the caller,
 * not from HTTP, job payload or an env-supplied position.
 */
import {createProtectiveExitTrustedScopeReader} from './protectiveExitTrustedScopeReader.mjs';
import {createProtectiveExitTickDriver} from './protectiveExitTickDriver.mjs';
import {createProtectiveExitWorkerHook} from './protectiveExitWorkerHook.mjs';

const deny=status=>Object.freeze({status,researchOnly:true,executionAllowed:false,
  submitAllowed:false,reservationAllowed:false,releaseAllowed:false,retryAllowed:false});
export function createProtectiveExitTrustedScopeHookAssembly({client,reader,accountId,fixed,
  trailing=Object.freeze({inspect:async()=>deny('DISABLED')}),trailingEnabled=()=>false,
  enabled=()=>false,isolatedStaging=()=>false,clock=Date.now,
  maxReadMs=3000,maxDurationMs=3000}={}){
  if(typeof fixed?.inspect!=='function'||typeof enabled!=='function'||
     typeof isolatedStaging!=='function'||typeof trailing?.inspect!=='function'||
     typeof trailingEnabled!=='function')throw Error('INVALID_TRUSTED_PROTECTIVE_HOOK');
  const source=createProtectiveExitTrustedScopeReader({client,reader,accountId,
    enabled,isolatedStaging,clock,maxReadMs});
  // Optional trailing preview may record a peak, never an order.
  const driver=createProtectiveExitTickDriver({fixed,trailing,enabled,
    isolatedStaging,activeAccount:source.activeAccount,clock,maxDurationMs});
  const hook=createProtectiveExitWorkerHook({driver,
    scopeForTick:source.read,enabled,isolatedStaging,trailingEnabled});
  let closing=null,closed=false;
  return Object.freeze({
    hook,
    close(){
      if(!closing){
        closed=true;
        // Revoke both the observation hook and driver before awaiting.
        hook.revoke();
        closing=Promise.allSettled([hook.drain(),source.close()]).then(outcomes=>{
          if(outcomes.some(x=>x.status==='rejected'))return deny('DRAIN_FAILED');
          return deny('DRAINED');
        });
      }
      return closing;
    },
    diagnostics(){return Object.freeze({scope:source.diagnostics(),hook:hook.diagnostics(),
      driver:driver.diagnostics(),closed,researchOnly:true,executionAllowed:false});}
  });
}
