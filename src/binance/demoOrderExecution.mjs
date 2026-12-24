import {orderIntent} from './orderIntent.mjs';
// Internal primitive only; protected reservation is never an execution permit.
export function createDemoOrderExecution({enabled=()=>false,safety,credentialsFor,submit,markUnknown}){
 let busy=false;
 const result=(status,orderId)=>({status,...(orderId?{orderId}:{}),executionAllowed:false});
 return Object.freeze({async run(input){
  if(busy)return result('BUSY');
  if(enabled()!==true)return result('DISABLED');
  busy=true;let intent;
  try{
   intent=orderIntent(input);
   const credentials=await credentialsFor(intent.accountId);
   if(enabled()!==true)return result('DISABLED');
   const context=input?.protection;
   const request=context===undefined?intent:Object.freeze({...intent,protection:context});
   const reserved=await safety.reserve(request);
   if(reserved?.status!=='RESERVED'||reserved.orderId!==intent.id)return result('BLOCKED');
   // Keep the durable reservation on every outcome, including timeout or rejection.
   let status='RECONCILIATION_REQUIRED';
   try{if(enabled()===true&&(await submit(intent,credentials))?.status==='ACKNOWLEDGED')status='ACKNOWLEDGED';}catch{}
   try{if(await markUnknown(intent.id)!==true)status='RECONCILIATION_REQUIRED';}catch{status='RECONCILIATION_REQUIRED';}
   return result(status,intent.id);
  }catch{return result('RECONCILIATION_REQUIRED',intent?.id);}finally{busy=false;}
 }});
}
