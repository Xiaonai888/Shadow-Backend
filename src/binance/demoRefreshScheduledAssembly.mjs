import {assembleDemoVerifiedPolicyScheduledResearch} from './demoVerifiedPolicyScheduledResearch.mjs';
import {createDemoRefreshScheduledRuntime} from './demoRefreshScheduledRuntime.mjs';
// Only the outer scheduler is exposed; never start the inner scheduler.
export function assembleDemoRefreshScheduledRuntime(options={}){
 const runtime=assembleDemoVerifiedPolicyScheduledResearch(options);
 const outer=createDemoRefreshScheduledRuntime({...options,runtime});
 return Object.freeze({...outer,revokePolicy:runtime.revokePolicy,policyStatus:runtime.policyStatus});
}
