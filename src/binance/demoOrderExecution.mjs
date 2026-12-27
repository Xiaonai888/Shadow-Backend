import {orderIntent} from './orderIntent.mjs';
// Internal primitive only; protected reservation is never an execution permit.
// A successful or ambiguous reserve MUST remain unresolved until central recovery.
export function createDemoOrderExecution({enabled=()=>false,safety,credentialsFor,submit,markUnknown}){
 if(typeof enabled!=='function'||typeof safety?.reserve!=='function'||
    typeof credentialsFor!=='function'||typeof submit!=='function'||
    typeof markUnknown!=='function')throw Error('INVALID_EXECUTION_DEPENDENCIES');
 let busy=false,held=false;
 const result=(status,orderId)=>Object.freeze({status,...(orderId?{orderId}:{}),executionAllowed:false});
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return Object.freeze({async run(input){
  if(!active())return result('DISABLED');
  if(busy)return result('BUSY');
  // An ambiguous or successfully reserved order must never be resubmitted by this instance.
  if(held)return result('RECONCILIATION_REQUIRED');
  busy=true;
  let intent,attemptedReserve=false;
  try{
   intent=orderIntent(input);
   const credentials=await credentialsFor(intent.accountId);
   if(!active())return result('DISABLED');
   const context=input?.protection;
   const request=context===undefined?intent:Object.freeze({...intent,protection:context});
   // Mark held BEFORE awaiting the durable reserve: an unknown outcome is never safe to retry.
   attemptedReserve=true;
   held=true;
   const reserved=await safety.reserve(request);
   if(reserved?.status!=='RESERVED'||reserved.orderId!==intent.id){
    return result('RECONCILIATION_REQUIRED',intent.id);
   }
   if(!active()){
    await markUnknown(intent.id).catch(()=>{});
    return result('RECONCILIATION_REQUIRED',intent.id);
   }
   let status='RECONCILIATION_REQUIRED';
   try{
    // Stop immediately before invocation prevents submission. Any in-flight
    // submission may have reached the exchange and always needs reconciliation.
    if(active()&&(await submit(intent,credentials))?.status==='ACKNOWLEDGED')status='ACKNOWLEDGED';
   }catch{/* Unknown exchange outcome: never retry POST. */}
   try{
    if(await markUnknown(intent.id)!==true)status='RECONCILIATION_REQUIRED';
   }catch{status='RECONCILIATION_REQUIRED';}
   return result(status,intent.id);
  }catch{
   return result('RECONCILIATION_REQUIRED',attemptedReserve?intent?.id:undefined);
  }finally{busy=false;}
 }});
}
