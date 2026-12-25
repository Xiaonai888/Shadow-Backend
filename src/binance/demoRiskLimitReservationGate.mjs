// Read-only gate: a matching row is not permission to submit.
export function createDemoRiskLimitReservationGate({readback,enabled=()=>false}){
 return async draft=>{
  try {
   if(enabled()!==true)return {status:'DISABLED',executionAllowed:false};
   const result=await readback(draft);
   return {status:result?.status==='MATCH_ONLY'&&result.executionAllowed===false?'ATOMIC_WRITER_REQUIRED':'RECONCILIATION_REQUIRED',executionAllowed:false};
  }catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}
 };
}
