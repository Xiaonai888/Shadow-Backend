import {sharedUpdateTrace,safeDiagnosticCode} from './promotionDiagnosticsSharedScope.service.js';
export function createWorkerStageObserver(runtime){
 return (job,stage,status,errorCode)=>{
  try { return sharedUpdateTrace(runtime,job)(stage,status,status==='success'?'STAGE_OK':'STAGE_FAILED',safeDiagnosticCode(errorCode,status==='success'?'COMPLETED':'UNKNOWN'),{file:'socialPromotionWorker.service.js',function:'run',destinationId:job?.connection_id,destinationDependent:true}); } catch {return false;}
 };
}
