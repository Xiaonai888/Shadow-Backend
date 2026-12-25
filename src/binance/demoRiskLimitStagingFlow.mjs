// Explicit staging invocation only; never retries a potentially committed write.
export function createLimitStagingFlow({writer,readback,preflight,enabled=()=>false}) {
 let busy=false;
 return async input=>{
 const result=status=>({status,executionAllowed:false});
 if(busy)return result('BUSY');
 busy=true;
 try {
 if(enabled()!==true)return result('DISABLED');
 const draft=Object.freeze(structuredClone(input));
 const p=await preflight(draft);
 if(p?.status!=='BUDGET_MATCH_ONLY'||p.executionAllowed!==false||p.reservationCreated!==false)return result('PREFLIGHT_DENIED');
 if(enabled()!==true)return result('DISABLED');
 const w=await writer(draft);
 if(w?.status!=='WRITE_REPORTED'||w.executionAllowed!==false)return result('RECONCILIATION_REQUIRED');
 const r=await readback(draft);
 return result(r?.status==='MATCH_ONLY'&&r.executionAllowed===false?'STAGING_RESERVED_NOT_SUBMITTED':'RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 };
}
