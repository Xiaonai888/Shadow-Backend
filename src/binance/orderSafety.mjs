import {orderIntent} from './orderIntent.mjs';
// Reservation only; no exchange submission. Integration must reconcile before releasing.
export function createOrderSafety({store,enabled=()=>false,activeAccount}){
 return Object.freeze({async reserve(input){
  if(enabled()!==true)return {status:'DISABLED',executionAllowed:false};
  try{const intent=orderIntent(input);if((await activeAccount.current()).id!==intent.accountId)return {status:'ACCOUNT_CHANGED',executionAllowed:false};
   const reserved=await store.reserve(intent);return {status:reserved===true?'RESERVED':'BLOCKED',orderId:intent.id,executionAllowed:false};
  }catch{return {status:'UNAVAILABLE',executionAllowed:false};}
 }});
}
