import {createResearchAccountPreviewRuntime} from './researchAccountPreviewRuntime.mjs';
import {createDemoResearchWorkerHost} from './demoResearchWorkerHost.mjs';
import {workerEnabled} from './demoWorkerPolicy.mjs';
export function assembleDemoResearchWorker({client,vault,accountId,policyFor,accountEnabled,env=process.env,clock=Date.now,fetcher=fetch}={}){
 if(typeof accountEnabled!=='function')throw Error('ACCOUNT_GATE_REQUIRED');
 const runtime=createResearchAccountPreviewRuntime({client,vault,accountId,policyFor,clock,fetcher,enabled:scope=>workerEnabled(env)&&accountEnabled(scope)===true});
 return createDemoResearchWorkerHost({runtime,env,clock});
}
