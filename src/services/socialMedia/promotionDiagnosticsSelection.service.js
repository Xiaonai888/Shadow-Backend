import {createPromotionDiagnosticsTrace} from './promotionDiagnosticsTrace.service.js';
import {diagnosticRpcReason} from './promotionDiagnosticsRpc.service.js';
const location={file:'sharedPromotionSelectionStore.service.js',function:'stage'};
export function observePromotionSelection({runtime,job}){
 const trace=createPromotionDiagnosticsTrace(runtime,job);
 const emit=(status,code,reason)=>trace('selection_v9',status,code,reason,location);
 return {entered:()=>emit('success','BRIDGE_ENTERED','CALLED'),disabled:()=>emit('disabled','BRIDGE_DISABLED','GUARD_FALSE'),result(state){if(['staged','existing'].includes(state))return emit('success','SELECTION_READY',state);if(['expired','unsupported'].includes(state))return emit('skipped','SELECTION_SKIPPED',state);return emit('failed','SELECTION_REJECTED',['invalid','claim_lost'].includes(state)?state:'UNEXPECTED_STATE');},failed(error){return emit('failed','SELECTION_FAILED',diagnosticRpcReason(error?.cause??error));}};
}
