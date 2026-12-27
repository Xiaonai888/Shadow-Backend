import {orderIntent} from './orderIntent.mjs';

// Internal durable reservation guard. Never signs, submits or releases orders.
export function createOrderSafety({store,enabled=()=>false,activeAccount}) {
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 const recheck=async input=>{
  if(!active())return false;
  try {
   const intent=orderIntent(input);
   const account=await activeAccount.current();
   return active()&&account?.id===intent.accountId;
  }catch{return false;}
 };
 return Object.freeze({
  recheck,
  async reserve(input) {
   if(!active())return {status:'DISABLED',executionAllowed:false};
   try {
    const intent=orderIntent(input);
    if(!await recheck(intent))return {status:'ACCOUNT_CHANGED',executionAllowed:false};
    // Only trusted internal callers may provide protection context.
    const context=input?.protection;
    const request=context===undefined?intent:Object.freeze({...intent,protection:context});
    const reserved=await store.reserve(request);
    if(reserved!==true)return {status:'BLOCKED',orderId:intent.id,executionAllowed:false};
    // A persisted reservation remains held when account/control changes.
    if(!await recheck(intent))return {status:'RESERVATION_UNCERTAIN',orderId:intent.id,executionAllowed:false};
    return {status:'RESERVED',orderId:intent.id,executionAllowed:false};
   }catch{return {status:'UNAVAILABLE',executionAllowed:false};}
  }
 });
}
