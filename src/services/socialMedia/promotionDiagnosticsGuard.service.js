import {createPromotionDiagnosticsTrace} from './promotionDiagnosticsTrace.service.js';
// Invoke at the actual branch, not by evaluating a guard a second time.
export function recordPromotionGuard(runtime,job,{stage,enabled,file,functionName,reason}){
 try{return createPromotionDiagnosticsTrace(runtime,job)(stage,enabled?'success':'disabled',enabled?'GUARD_PASSED':'GUARD_BLOCKED',reason,{file,function:functionName});}catch{return false;}
}
