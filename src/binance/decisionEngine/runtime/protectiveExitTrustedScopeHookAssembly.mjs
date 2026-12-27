/**
 * Single opt-in READ-ONLY protective hook to inject into the existing worker.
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
  enabled=()=>false,isolatedStaging=()=>false,clock=Date.now,
  maxReadMs=3000,maxDurationMs=3000}={}){
  if(typeof fixed?.inspect!=='function'||typeof enabled!=='function'||
     typeof isolatedStaging!=='function')throw Error('INVALID_TRUSTED_PROTECTIVE_HOOK');
  const source=createProtectiveExitTrustedScopeReader({client,reader,accountId,
    enabled,isolatedStaging,clock,maxReadMs});
  // Trailing remains explicitly disabled: Testnet bookTicker provides a server
  // receipt, not an authenticated exchange event; this grants no exit action.
  const trailing=Object.freeze({inspect:async()=>deny('DISABLED')});
  const driver=createProtectiveExitTickDriver({fixed,trailing,enabled,
    isolatedStaging,activeAccount:source.activeAccount,clock,maxDurationMs});
  const hook=createProtectiveExitWorkerHook({driver,
    scopeForTick:source.read,enabled,isolatedStaging,trailingEnabled:()=>false});
  let closing=null;
  return Object.freeze({
    hook,
    close(){if(!closing){hook.revoke();closing=Promise.all([hook.drain(),source.close()])
      .then(()=>deny('DRAINED'));}return closing;},
    diagnostics(){return Object.freeze({scope:source.diagnostics(),hook:hook.diagnostics(),
      driver:driver.diagnostics(),researchOnly:true,executionAllowed:false});}
  });
}
