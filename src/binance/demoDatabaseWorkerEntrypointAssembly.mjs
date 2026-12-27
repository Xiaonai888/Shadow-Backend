import {createDemoDatabaseWorkerEntrypoint} from './demoDatabaseWorkerEntrypoint.mjs';
import {createDemoWorkerStartup} from './demoWorkerStartup.mjs';
import {createDemoWorkerServiceLifecycle} from './demoWorkerServiceLifecycle.mjs';
import {assembleDemoDatabasePolicyRuntime} from './demoDatabasePolicyRuntime.mjs';
import {createDemoWorkerProcessOwner} from './demoWorkerProcessOwner.mjs';

/**
 * The ONLY database worker entrypoint assembly. An optional preconstructed,
 * trusted read-only hook is forwarded into the existing runtime, never an
 * alternative worker. Default main() passes no hook => old research behavior.
 * Protect this injection boundary: never populate it from env, HTTP, or jobs.
 */
export function assembleDemoDatabaseWorkerEntrypoint(options={}) {
 const {protectiveHook=null,protectiveEnabled=()=>false,isolatedStaging=()=>false,
  ...entrypointOptions}=options;
 return createDemoDatabaseWorkerEntrypoint({
  ...entrypointOptions,
  startup:createDemoWorkerStartup,
  lifecycle:createDemoWorkerServiceLifecycle,
  assembleRuntime:runtimeOptions=>assembleDemoDatabasePolicyRuntime({
   ...runtimeOptions,protectiveHook,protectiveEnabled,isolatedStaging
  }),
  createOwner:createDemoWorkerProcessOwner
 });
}
