import {orderIntent} from './orderIntent.mjs';
import {checkDemoRisk} from './demoRiskPolicy.mjs';
// Snapshot provider must use trusted server-side data, never request-body balances.
export function createGuardedDemoExecution({execution,snapshotFor,policyFor,enabled=()=>false,clock=Date.now}){
 let busy=false;
 const deny=status=>({status,executionAllowed:false});
 return Object.freeze({async run(input){
  if(busy)return deny('BUSY');if(enabled()!==true)return deny('DISABLED');busy=true;
  try{const intent=orderIntent(input);const policy=await policyFor(intent.accountId);const snapshot=await snapshotFor(intent);
   if(enabled()!==true||!checkDemoRisk(intent,snapshot,policy,clock()))return deny('RISK_BLOCKED');
   return await execution.run(intent);
  }catch{return deny('RISK_UNAVAILABLE');}finally{busy=false;}
 }});
}
