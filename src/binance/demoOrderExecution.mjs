import {orderIntent} from './orderIntent.mjs';

// Internal Spot Demo primitive. It is NOT registered with the worker or HTTP API.
// A durable reservation, including an ambiguous one, is never a permit to retry.
export function createDemoOrderExecution({enabled=()=>false,safety,riskChecks,credentialsFor,submit,markUnknown}) {
 if(typeof enabled!=='function'||typeof safety?.reserve!=='function'||
    typeof safety?.recheck!=='function'||
    typeof riskChecks?.beforeReservation!=='function'||
    typeof riskChecks?.beforeSubmission!=='function'||
    typeof credentialsFor!=='function'||typeof submit!=='function'||
    typeof markUnknown!=='function')throw Error('INVALID_EXECUTION_DEPENDENCIES');
 let busy=false,held=false;
 const result=(status,orderId)=>Object.freeze({status,...(orderId?{orderId}:{}),executionAllowed:false});
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 const check=async(fn,intent)=>{try{return (await fn(intent))===true&&active();}catch{return false;}};
 const holdUnknown=async id=>{try{return (await markUnknown(id))===true;}catch{return false;}};
 return Object.freeze({async run(input) {
  if(!active())return result('DISABLED');
  if(busy)return result('BUSY');
  if(held)return result('RECONCILIATION_REQUIRED');
  busy=true;
  let intent,attemptedReserve=false;
  try {
   intent=orderIntent(input);
   // Never fetch signing credentials or acquire a reservation before risk approval.
   if(!await check(riskChecks.beforeReservation,intent))return result('RISK_BLOCKED');
   const credentials=await credentialsFor(intent.accountId);
   if(!active())return result('DISABLED');
   const context=input?.protection;
   const request=context===undefined?intent:Object.freeze({...intent,protection:context});
   // From this point forward a DB timeout is ambiguous. Never submit/retry it.
   attemptedReserve=true;
   held=true;
   const reserved=await safety.reserve(request);
   if(reserved?.status!=='RESERVED'||reserved.orderId!==intent.id){
    return result('RECONCILIATION_REQUIRED',intent.id);
   }
   // Reservation approval never becomes submission approval. Re-read the
   // durable risk state and active account, and stop if either has changed.
   if(!await check(riskChecks.beforeSubmission,intent)||
      !await check(safety.recheck,intent)) {
    await holdUnknown(intent.id);
    return result('RECONCILIATION_REQUIRED',intent.id);
   }
   let status='RECONCILIATION_REQUIRED';
   try {
    // Stop immediately before invocation is a hard veto; an in-flight POST
    // cannot be cancelled safely or replayed without recovery.
    if(active()&&(await submit(intent,credentials))?.status==='ACKNOWLEDGED')
     status='ACKNOWLEDGED';
   }catch{/* Unknown exchange outcome: never retry POST. */}
   if(!await holdUnknown(intent.id))status='RECONCILIATION_REQUIRED';
   return result(status,intent.id);
  }catch{
   return result('RECONCILIATION_REQUIRED',attemptedReserve?intent?.id:undefined);
  }finally{busy=false;}
 }});
}
