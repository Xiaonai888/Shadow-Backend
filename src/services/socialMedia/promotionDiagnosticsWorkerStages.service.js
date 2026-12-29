import {metaDiagnosticReason} from './promotionDiagnosticsMetaReason.service.js';
import {sharedUpdateTrace,safeDiagnosticCode} from './promotionDiagnosticsSharedScope.service.js';
export function createWorkerStageObserver(runtime){
 return (job,stage,status,errorCode,error)=>{
  try { return sharedUpdateTrace(runtime,job)(stage,status,status==='success'?'STAGE_OK':'STAGE_FAILED',metaDiagnosticReason(safeDiagnosticCode(errorCode,status==='success'?'COMPLETED':'UNKNOWN'),error),{file:'socialPromotionWorker.service.js',function:'run',destinationId:job?.connection_id,destinationDependent:true}); } catch {return false;}
 };
}
