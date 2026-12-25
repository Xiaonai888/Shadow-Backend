import {assembleDemoRefreshScheduledRuntime} from './demoRefreshScheduledAssembly.mjs';
import {createDemoWorkerProcessOwner} from './demoWorkerProcessOwner.mjs';
// Explicit server-owned dependencies only; no HTTP route or automatic start.
export function assembleDemoWorkerProcess(options={}){
 const runtime=assembleDemoRefreshScheduledRuntime(options);
 return createDemoWorkerProcessOwner({runtime,env:options.env});
}
