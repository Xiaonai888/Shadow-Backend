// Internal staging only. Never submits or releases an order.
export function createExecutionStageRuntime({fence,review,enabled=()=>false}) {
 const result=status=>Object.freeze({status,executionAllowed:false,retryAllowed:false,releaseAllowed:false});
 const active=()=>{try{return enabled()===true}catch{return false}};
 let busy=false,held=false;
 return Object.freeze({async run(input){
 if(!active())return result('DISABLED');
 if(busy)return result('BUSY'); if(held)return result('RECONCILIATION_REQUIRED');
 busy=true;
 try {const draft=Object.freeze(structuredClone(input));
 if(await review(draft)!==true||!active())return result('REVIEW_BLOCKED');
 held=true; const r=await fence.stage(draft);
 return result(active()&&r?.status==='ATOMIC_RESERVATION_VERIFIED_HELD'&&r.executionAllowed===false&&r.retryAllowed===false&&r.releaseAllowed===false?'HELD_FOR_REVIEW':'RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED')}finally{busy=false}
 },async inspect(input){if(!active())return result('DISABLED');try{const r=await fence.inspect(structuredClone(input));return result(active()&&r?.status==='UNRESOLVED_RECORD_HELD'&&r.executionAllowed===false&&r.retryAllowed===false&&r.releaseAllowed===false?'UNRESOLVED_RECORD_HELD':'RECONCILIATION_REQUIRED')}catch{return result('RECONCILIATION_REQUIRED')}}});
}
