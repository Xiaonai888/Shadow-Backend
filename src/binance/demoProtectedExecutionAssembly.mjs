import {createProtectedExecutionRuntime} from './demoProtectedExecutionRuntime.mjs';
import {createLimitStagingWriter} from './demoRiskLimitStagingWriter.mjs';
import {normalizeStagingTimeoutDraft} from './demoStagingTimeoutMatch.mjs';
import {readStagingTimeoutRow} from './demoStagingTimeoutQuery.mjs';
export function createProtectedExecutionAssembly({accountId,client,query,review,isolatedStaging=()=>false,enabled=()=>false}){
 const active=()=>isolatedStaging()===true&&enabled()===true;
 return createProtectedExecutionRuntime({enabled:active,review,normalize:d=>({...normalizeStagingTimeoutDraft(d,accountId),status:'DRAFT_ONLY',executionAllowed:false,side:'BUY',type:'LIMIT',timeInForce:'GTC'}),write:createLimitStagingWriter({client,isolatedStaging:active}),read:d=>readStagingTimeoutRow(query,d.accountId,d.id)});
}
