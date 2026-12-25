// Explicit invocation, no order submission or retry.
export function createReservedStagingRuntime({flow,review,enabled=()=>false}) {
 let busy=false;
 return async input=>{
 const result=status=>({status,executionAllowed:false});
 if(busy)return result('BUSY');
 busy=true;
 try {
 if(enabled()!==true)return result('DISABLED');
 const draft=Object.freeze(structuredClone(input));
 const r=await flow(draft);
 if(r?.status!=='STAGING_RESERVED_NOT_SUBMITTED'||r.executionAllowed!==false)return result('STAGING_NOT_CONFIRMED');
 if(enabled()!==true)return result('RECONCILIATION_REQUIRED');
 const v=await review(draft);
 return result(enabled()===true&&v?.status==='PROTECTION_REVIEW_ONLY'&&v.executionAllowed===false?'STAGING_REVIEWED_NOT_SUBMITTED':'RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 };
}
