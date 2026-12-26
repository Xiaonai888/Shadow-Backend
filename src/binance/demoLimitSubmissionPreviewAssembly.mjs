import {createDemoLimitExecutionBoundaryAssembly} from './demoLimitExecutionBoundaryAssembly.mjs';
import {readStagingTimeoutRow} from './demoStagingTimeoutQuery.mjs';
import {normalizeStagingTimeoutDraft} from './demoStagingTimeoutMatch.mjs';
import {createLimitSubmissionPreview} from './demoLimitSubmissionPreview.mjs';
export function createLimitSubmissionPreviewAssembly({accountId,query,enabled=()=>false,isolatedStaging=()=>false}){
 const active=()=>enabled()===true&&isolatedStaging()===true;
 return createLimitSubmissionPreview({enabled:active,boundary:createDemoLimitExecutionBoundaryAssembly({accountId,enabled:active,isolatedStaging}),read:d=>{const n=normalizeStagingTimeoutDraft(d,accountId);return readStagingTimeoutRow(query,n.accountId,n.id)}});
}
