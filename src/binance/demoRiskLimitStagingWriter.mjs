import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
import {units} from './demoRiskLimitBound.mjs';

// Owner-only isolated staging adapter; no exchange operations or service-role
// grant. A durable SQL write may succeed even if its RPC response is lost.
export function createLimitStagingWriter({client,isolatedStaging=()=>false}) {
 const attempted=new Set();
 const result=status=>({status,executionAllowed:false});
 const active=()=>{try{return isolatedStaging()===true;}catch{return false;}};
 return async draft=>{
  try {
   if(!active())return result('DISABLED');
   const wire=buildLimitWireContract(draft);
   if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(draft.accountId??''))
    return result('INVALID_DRAFT');
   const q=units(wire.quantity),p=units(wire.price),r=units(draft.reservedQuote);
   const s=units(draft.stopPrice),t=units(draft.targetPrice);
   if(s<=0n||s>=p||t<=p||r*10n**16n<q*p)
    return result('INVALID_DRAFT');
   const key=`${draft.accountId.toLowerCase()}:${wire.newClientOrderId}`;
   if(attempted.has(key))return result('RECONCILIATION_REQUIRED');
   if(!active())return result('DISABLED');

   // Claim before awaiting the RPC. Concurrent callers and lost DB replies
   // cannot trigger another write for this account/order in this process.
   attempted.add(key);
   const {data,error}=await client.schema('public').rpc('binance_bot_reserve_demo_limit_staging',{
    p_account:draft.accountId.toLowerCase(),p_id:wire.newClientOrderId,p_symbol:wire.symbol,
    p_quantity:wire.quantity,p_price:wire.price,p_reserved:draft.reservedQuote,
    p_stop:draft.stopPrice,p_target:draft.targetPrice,
   });
   if(!active()||error)return result('RECONCILIATION_REQUIRED');
   return result(data===true?'WRITE_REPORTED':data===false?'DENIED':'RECONCILIATION_REQUIRED');
  }catch{return result('RECONCILIATION_REQUIRED');}
 };
}
