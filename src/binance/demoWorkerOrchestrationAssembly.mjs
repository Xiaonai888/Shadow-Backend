import {createDemoWorkerClaim} from './demoWorkerClaim.mjs';
import {createDemoWorkerOrchestration} from './demoWorkerOrchestration.mjs';
import {workerEnabled} from './demoWorkerPolicy.mjs';
export function assembleDemoWorker({client,preview,env=process.env,clock=Date.now}={}){
 if(typeof client?.schema!=='function')throw Error('INVALID_CLIENT');
 return createDemoWorkerOrchestration({claim:createDemoWorkerClaim(client),preview,enabled:()=>workerEnabled(env),clock});
}
