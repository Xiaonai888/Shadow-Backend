import {matchLimitReservation} from './demoRiskLimitReservationMatch.mjs';
export function createDemoRiskLimitReadback({client}) {
 return async draft=>{
  const denied={status:'RECONCILIATION_REQUIRED',executionAllowed:false};
  try {
   if(draft?.status!=='DRAFT_ONLY'||draft.executionAllowed!==false||!/^shd_[a-f0-9]{32}$/.test(draft.id??'')||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(draft.accountId??''))return denied;
   const {data,error}=await client.schema('public').rpc('binance_bot_demo_limit_readback',{p_account:draft.accountId,p_id:draft.id});
   if(error||data?.executionAllowed!==false)return denied;
   return matchLimitReservation(draft,data);
  }catch{return denied;}
 };
}
