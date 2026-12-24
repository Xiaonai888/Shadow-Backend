import { orderIntent } from './orderIntent.mjs';
// Reservation only; existing active-account and gate checks remain mandatory.
export function createOrderSafety({store,enabled=()=>false,activeAccount}){
 return Object.freeze({async reserve(input){
  if(enabled()!==true)return {status:'DISABLED',executionAllowed:false};
  try{
   const intent=orderIntent(input);
   if((await activeAccount.current())?.id!==intent.accountId)return {status:'ACCOUNT_CHANGED',executionAllowed:false};
   // Preserve the trusted protection context across orderIntent normalization.
   // Never accept proof from an HTTP request; this method is internal-only.
   const context=input?.protection;
   const reserved=await store.reserve(context === undefined ? intent : Object.freeze({...intent,protection:context}));
   return {status:reserved===true?'RESERVED':'BLOCKED',orderId:intent.id,executionAllowed:false};
  }catch{return {status:'UNAVAILABLE',executionAllowed:false};}
 }});
}
