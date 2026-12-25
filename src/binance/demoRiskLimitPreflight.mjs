import {units} from './demoRiskLimitBound.mjs';
export function createDemoRiskLimitPreflight({client,enabled=()=>false}){
 return async draft=>{
 const result=status=>({status,executionAllowed:false,reservationCreated:false});
 try{
 if(enabled()!==true)return result('DISABLED');
 if(draft?.status!=='DRAFT_ONLY'||draft.executionAllowed!==false||draft.type!=='LIMIT'||draft.side!=='BUY'||draft.timeInForce!=='GTC'||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(draft.accountId??'')||!/^shd_[a-f0-9]{32}$/.test(draft.id??'')||!/^[A-Z0-9]{2,16}USDT$/.test(draft.symbol??''))return result('INVALID_DRAFT');
 const q=units(draft.quantity),p=units(draft.price),r=units(draft.reservedQuote);
 if(q<=0n||p<=0n||r*10n**16n<q*p)return result('INVALID_DRAFT');
 const {data,error}=await client.schema('public').rpc('binance_bot_demo_limit_preflight',{p_account:draft.accountId,p_id:draft.id,p_symbol:draft.symbol,p_quantity:draft.quantity,p_price:draft.price,p_reserved:draft.reservedQuote});
 if(error||data?.executionAllowed!==false||data.reservationCreated!==false)return result('PREFLIGHT_UNAVAILABLE');
 return result(data.budgetPassed===true?'BUDGET_MATCH_ONLY':'BUDGET_DENIED');
 }catch{return result('PREFLIGHT_UNAVAILABLE');}
 };
}
