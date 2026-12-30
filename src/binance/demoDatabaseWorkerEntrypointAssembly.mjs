import {createDemoDatabaseWorkerEntrypoint} from './demoDatabaseWorkerEntrypoint.mjs';
import {createDemoWorkerStartup} from './demoWorkerStartup.mjs';
import {createDemoWorkerServiceLifecycle} from './demoWorkerServiceLifecycle.mjs';
import {assembleDemoDatabasePolicyRuntime} from './demoDatabasePolicyRuntime.mjs';
import {createDemoWorkerProcessOwner} from './demoWorkerProcessOwner.mjs';
import {createDemoProtectiveSellEntrypointBindings} from './demoProtectiveSellEntrypointBindings.mjs';

/**
 * The ONLY database worker entrypoint assembly. Opt-in staging diagnostics
 * share its existing research-only hook; there is NO extra scheduler or worker.
 * Default path stays identical: no reader => no SELL hook, no database reads.
 * These injected dependencies MUST be trusted backend-only values, not env,
 * API/HTTP request bodies, or job payloads. No Binance submission is possible.
 */
export function assembleDemoDatabaseWorkerEntrypoint(options={}) {
 const {protectiveHook=null,protectiveEnabled=()=>false,isolatedStaging=()=>false,
  protectiveSellReadCandidate=null,protectiveSellEnabled=()=>false,
  protectiveSellIsolatedStaging=()=>false,...entrypointOptions}=options;
 if(protectiveSellReadCandidate!==null&&protectiveHook!==null)
  throw Error('DUPLICATE_PROTECTIVE_HOOK');
 if(![protectiveEnabled,isolatedStaging,protectiveSellEnabled,
  protectiveSellIsolatedStaging].every(v=>typeof v==='function'))
  throw Error('INVALID_PROTECTIVE_GATES');
 // All four gates must approve. Any throw or non-boolean result fails closed.
 const sellActive=()=>{
  try{return protectiveEnabled()===true&&isolatedStaging()===true&&
   protectiveSellEnabled()===true&&protectiveSellIsolatedStaging()===true;}
  catch{return false;}
 };
 const sellHook=createDemoProtectiveSellEntrypointBindings({
  client:entrypointOptions.client,readCandidate:protectiveSellReadCandidate,
  enabled:sellActive,isolatedStaging:sellActive
 });
 return createDemoDatabaseWorkerEntrypoint({
  ...entrypointOptions,
  startup:createDemoWorkerStartup,
  lifecycle:createDemoWorkerServiceLifecycle,
  assembleRuntime:runtimeOptions=>assembleDemoDatabasePolicyRuntime({
   ...runtimeOptions,
   protectiveHook:sellHook??protectiveHook,
   protectiveEnabled:sellHook?sellActive:protectiveEnabled,
   isolatedStaging:sellHook?sellActive:isolatedStaging
  }),
  createOwner:createDemoWorkerProcessOwner
 });
}
