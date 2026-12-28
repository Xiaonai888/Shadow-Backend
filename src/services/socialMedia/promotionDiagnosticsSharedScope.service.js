import {createPromotionDiagnosticsTrace} from './promotionDiagnosticsTrace.service.js';
export function sharedUpdateTrace(runtime,job){
 const update=job?.source_topic==='update' && job?.post_kind==='update';
 return createPromotionDiagnosticsTrace(runtime,update?{kind:'update',id:job.shared_source_queue_id,language:job.language}:null);
}
// Unknown scope is explicitly marked; never fabricate a source queue ID.
export function sharedRuntimeEvent(runtime,stage,status,code,reason,file,fn){
 try{if(!runtime.active())return false;return runtime.record({source:'update_today',stage:`shared_unattributed_${stage}`,status,code,reason,file,function:fn});}catch{return false;}
}
export function safeDiagnosticCode(value,fallback){return typeof value==='string'&&/^[A-Z][A-Z0-9_]{0,99}$/.test(value)?value:fallback;}
