import {createDemoLimitExecutionBoundary} from './demoLimitExecutionBoundary.mjs';
import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
import {normalizeStagingTimeoutDraft} from './demoStagingTimeoutMatch.mjs';
import {matchesProtectedExecution} from './demoProtectedExecutionReview.mjs';
export function createDemoLimitExecutionBoundaryAssembly({accountId,isolatedStaging=()=>false,enabled=()=>false}={}){
 return createDemoLimitExecutionBoundary({enabled:()=>isolatedStaging()===true&&enabled()===true,wireBuilder:buildLimitWireContract,match:matchesProtectedExecution,normalize:d=>({...normalizeStagingTimeoutDraft(d,accountId),status:'DRAFT_ONLY',executionAllowed:false,side:'BUY',type:'LIMIT',timeInForce:'GTC'})});
}
