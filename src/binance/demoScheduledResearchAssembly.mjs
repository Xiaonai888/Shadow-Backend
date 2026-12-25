import {assembleDemoResearchWorker} from './demoResearchWorkerAssembly.mjs';
import {createDemoScheduledResearchRuntime} from './demoScheduledResearchRuntime.mjs';
export function assembleDemoScheduledResearch({client,vault,accountId,policyFor,accountEnabled,env=process.env,clock=Date.now,fetcher=fetch,setTimer,clearTimer}={}){
 const host=assembleDemoResearchWorker({client,vault,accountId,policyFor,accountEnabled,env,clock,fetcher});
 const scheduler=createDemoScheduledResearchRuntime({host,env,clock,setTimer,clearTimer});
 return Object.freeze({host,scheduler});
}
