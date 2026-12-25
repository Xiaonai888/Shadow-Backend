import {createDemoAuthenticatedPreviewHost} from './demoAuthenticatedPreviewHost.mjs';
import {assembleDemoWorker} from './demoWorkerOrchestrationAssembly.mjs';
export function assembleDemoPreviewHost({client,preview,env=process.env,clock=Date.now}={}){
 const runtime=assembleDemoWorker({client,preview,env,clock});
 return createDemoAuthenticatedPreviewHost({runtime,env,clock});
}
