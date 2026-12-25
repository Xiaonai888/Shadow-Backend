import {buildLimitReservationDraft} from './demoRiskLimitReservationDraft.mjs';
export function createDemoRiskLimitPreflightReview({preflight}){
 return async (intent,plan,budget)=>{
 const denied=status=>({status,executionAllowed:false,reservationCreated:false});
 try{
 const draft=buildLimitReservationDraft(intent,plan,budget);
 if(draft.status!=='DRAFT_ONLY')return denied('DRAFT_DENIED');
 const r=await preflight(draft);
 if(r?.status!=='BUDGET_MATCH_ONLY'||r.executionAllowed!==false||r.reservationCreated!==false)return denied('PREFLIGHT_DENIED');
 return denied('ATOMIC_WRITER_REQUIRED');
 }catch{return denied('PREFLIGHT_DENIED');}
 };
}
