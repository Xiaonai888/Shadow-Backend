import {createDemoDatabaseWorkerEntrypoint} from './demoDatabaseWorkerEntrypoint.mjs';
import {createDemoWorkerStartup} from './demoWorkerStartup.mjs';
import {createDemoWorkerServiceLifecycle} from './demoWorkerServiceLifecycle.mjs';
import {assembleDemoDatabasePolicyRuntime} from './demoDatabasePolicyRuntime.mjs';
import {createDemoWorkerProcessOwner} from './demoWorkerProcessOwner.mjs';
export function assembleDemoDatabaseWorkerEntrypoint(options={}) {
 return createDemoDatabaseWorkerEntrypoint({...options,startup:createDemoWorkerStartup,lifecycle:createDemoWorkerServiceLifecycle,assembleRuntime:assembleDemoDatabasePolicyRuntime,createOwner:createDemoWorkerProcessOwner});
}
