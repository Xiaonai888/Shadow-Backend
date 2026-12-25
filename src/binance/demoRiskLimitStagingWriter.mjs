import {buildLimitWireContract} from './demoRiskLimitWireContract.mjs';
import {units} from './demoRiskLimitBound.mjs';
// Owner-only isolated staging adapter. No exchange calls or service-role grant.
export function createLimitStagingWriter({client,isolatedStaging=()=>false}) {
 return async draft=>{
 const result=status=>({status,executionAllowed:false});
 try {
 if(isolatedStaging()!==true)return result('DISABLED');
 buildLimitWireContract(draft);
 if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(draft.accountId??''))return result('INVALID_DRAFT');
 const q=units(draft.quantity),p=units(draft.price),r=units(draft.reservedQuote),s=units(draft.stopPrice),t=units(draft.targetPrice);
 if(s<=0n||s>=p||t<=p||r*10n**16n<q*p)return result('INVALID_DRAFT');
 const {data,error}=await client.schema('public').rpc('binance_bot_reserve_demo_limit_staging',{p_account:draft.accountId,p_id:draft.id,p_symbol:draft.symbol,p_quantity:draft.quantity,p_price:draft.price,p_reserved:draft.reservedQuote,p_stop:draft.stopPrice,p_target:draft.targetPrice});
 return result(error?'RECONCILIATION_REQUIRED':data===true?'WRITE_REPORTED':data===false?'DENIED':'RECONCILIATION_REQUIRED');
 }catch{return result('RECONCILIATION_REQUIRED');}
 };
}
