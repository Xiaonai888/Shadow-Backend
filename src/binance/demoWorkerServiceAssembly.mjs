import {createDemoWorkerStartup} from './demoWorkerStartup.mjs';
import {assembleDemoWorkerProcess} from './demoWorkerProcessAssembly.mjs';
import {createDemoWorkerServiceLifecycle} from './demoWorkerServiceLifecycle.mjs';
// Explicit dependencies; caller owns the authoritative policy source.
export function assembleDemoWorkerService({client,vault,trustedPolicyFor,enabled=()=>false,env=process.env,signals,onFailure,clock=Date.now,fetcher=globalThis.fetch}={}){
 const startup=createDemoWorkerStartup({env,assemble:config=>assembleDemoWorkerProcess({client,vault,accountId:config.accountId,trustedPolicyFor,enabled,env,clock,fetcher})});
 return createDemoWorkerServiceLifecycle({startup,signals,onFailure});
}
