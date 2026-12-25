import {createDemoAsyncPolicyRefresh} from './demoAsyncPolicyRefresh.mjs';
import {createDemoResearchLedgerAuthority} from './demoResearchLedgerAuthority.mjs';
import {normalizeResearchPreviewPolicy} from './researchPreviewPolicy.mjs';
import {normalizeResearchAccountId} from './decisionEngine/runtime/researchAccountSnapshot.mjs';
import {assembleDemoPolicyBoundScheduledResearch} from './demoPolicyBoundScheduledResearch.mjs';
import {createDemoRefreshScheduledRuntime} from './demoRefreshScheduledRuntime.mjs';
export function assembleDemoAsyncPolicyRuntime(options={}){
 const {client,readPolicy,enabled=()=>false,clock=Date.now}=options;
 if(typeof readPolicy!=='function')throw Error('POLICY_READER_REQUIRED');
 const accountId=normalizeResearchAccountId(options.accountId);
 const runtime=assembleDemoPolicyBoundScheduledResearch({...options,accountId});
 const ledger=createDemoResearchLedgerAuthority({client,accountId,clock});
 const refresh=createDemoAsyncPolicyRefresh({accountId,clock,enabled,readLedger:ledger.read,readPolicy,normalize:normalizeResearchPreviewPolicy,publish:runtime.publishPolicy,revoke:runtime.revokePolicy});
 const outer=createDemoRefreshScheduledRuntime({...options,runtime:{host:runtime.host,refreshPolicy:refresh.refresh,revokePolicy:refresh.revoke,async close(){await Promise.all([refresh.close(),runtime.close()]);}}});
 return Object.freeze({...outer,revokePolicy:refresh.revoke});
}
