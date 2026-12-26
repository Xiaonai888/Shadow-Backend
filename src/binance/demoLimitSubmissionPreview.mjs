// Read-only preparation. A held reservation is not authorization to submit.
export function createLimitSubmissionPreview({boundary,read,enabled=()=>false}){
 const result=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
 return async draft=>{try{if(enabled()!==true)return result('DISABLED');const d=structuredClone(draft);const row=await read(d);if(enabled()!==true)return result('DISABLED');const r=boundary.inspect(d,row);return result(r?.status==='LIMIT_PAYLOAD_VERIFIED_HELD'&&r.executionAllowed===false?'READY_FOR_MANUAL_REVIEW':'RECONCILIATION_REQUIRED')}catch{return result('RECONCILIATION_REQUIRED')}};
}
