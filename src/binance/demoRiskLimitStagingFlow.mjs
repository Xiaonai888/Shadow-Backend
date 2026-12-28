// Explicit staging only. Once a database write is attempted, its outcome may
// be durable even when the response is lost. The same runtime never retries.
export function createLimitStagingFlow({writer,readback,preflight,enabled=()=>false}) {
 let busy=false;
 let held=false;
 const result=status=>({status,executionAllowed:false});
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return async input=>{
  if(busy)return result('BUSY');
  if(held)return result('RECONCILIATION_REQUIRED');
  busy=true;
  try {
   if(!active())return result('DISABLED');
   const draft=Object.freeze(structuredClone(input));
   const p=await preflight(draft);
   if(!active())return result('DISABLED');
   if(p?.status!=='BUDGET_MATCH_ONLY'||p.executionAllowed!==false||
      p.reservationCreated!==false)return result('PREFLIGHT_DENIED');

   // No call beyond this point may safely repeat the same reservation write:
   // SQL might commit even when the client receives a timeout or rejection.
   held=true;
   const w=await writer(draft);
   if(!active()||w?.status!=='WRITE_REPORTED'||w.executionAllowed!==false)
    return result('RECONCILIATION_REQUIRED');
   const r=await readback(draft);
   return result(active()&&r?.status==='MATCH_ONLY'&&r.executionAllowed===false?
    'STAGING_RESERVED_NOT_SUBMITTED':'RECONCILIATION_REQUIRED');
  }catch{return result('RECONCILIATION_REQUIRED');}
  finally{busy=false;}
 };
}
