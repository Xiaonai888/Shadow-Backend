// Explicit staging invocation only. The inspector never authorizes a retry.
export function createTimeoutRuntimeBridge({runtime,inspector,enabled=()=>false}={}) {
 if(typeof runtime!=='function'||typeof inspector?.inspect!=='function'||typeof enabled!=='function')throw Error('INVALID_BRIDGE');
 let busy=false, attempted=false;
 const result=(status,inspection=null)=>Object.freeze({status,inspection,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return async original=>{
 if(!active())return result('DISABLED');
 if(busy)return result('BUSY');
 if(attempted)return result('RECONCILIATION_REQUIRED');
 busy=true;
 try{
 const draft=structuredClone(original);
 attempted=true;
 let r;try{r=await runtime(structuredClone(draft));}catch{}
 if(!active())return result('RECONCILIATION_REQUIRED');
 if(r?.executionAllowed===false&&r.status==='HELD_FOR_REVIEW')return result('HELD_FOR_REVIEW');
 if(r?.executionAllowed===false&&r.status==='DISABLED')return result('DISABLED');
 let evidence;try{evidence=await inspector.inspect(draft);}catch{}
 if(!active())return result('RECONCILIATION_REQUIRED');
 const allowed=['RESERVATION_AND_PROTECTION_MATCHED','UNKNOWN_RECORD_HELD','RECONCILED_RECORD_ONLY','ABSENT_NOT_PROVEN','RESERVATION_MISMATCH','PROTECTION_MISMATCH','READBACK_INVALID','READBACK_UNAVAILABLE','INVALID_DRAFT','BUSY','DISABLED'];
 return result('RECONCILIATION_REQUIRED',evidence?.executionAllowed===false&&evidence.retryAllowed===false&&evidence.releaseAllowed===false&&evidence.exchangeExecutionVerified===false&&allowed.includes(evidence.status)?evidence.status:null);
 }catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 };
}
