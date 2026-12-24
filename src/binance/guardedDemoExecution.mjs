import {orderIntent} from './orderIntent.mjs';
import {checkDemoRisk} from './demoRiskPolicy.mjs';
// Existing snapshot and risk policy remain mandatory before reservation.
export function createGuardedDemoExecution({execution,snapshotFor,policyFor,enabled=()=>false,clock=Date.now}){
 let busy=false;
 const deny=status=>({status,executionAllowed:false});
 return Object.freeze({async run(input){
  if(busy)return deny('BUSY');if(enabled()!==true)return deny('DISABLED');busy=true;
  try{
   const intent=orderIntent(input);
   const policy=await policyFor(intent.accountId);
   const snapshot=await snapshotFor(intent);
   if(enabled()!==true||!checkDemoRisk(intent,snapshot,policy,clock()))return deny('RISK_BLOCKED');
   const scoped=input?.protection===undefined?intent:Object.freeze({...intent,protection:input.protection});
   return await execution.run(scoped);
  }catch{return deny('RISK_UNAVAILABLE');}finally{busy=false;}
 }});
}
