// Isolated staging owner connection only. Never expose through HTTP.
export function createReservedOwnerReview({query,enabled=()=>false}) {
 return async ({accountId,id}={})=>{
 const deny=()=>({status:'REVIEW_DENIED',executionAllowed:false});
 try {
 if(enabled()!==true||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(accountId??'')||! /^shd_[a-f0-9]{32}$/.test(id??''))return deny();
 const r=await query('SELECT public.binance_bot_demo_reserved_protection_review($1::uuid,$2::text) AS review',[accountId,id]);
 const v=r?.rows?.length===1?r.rows[0].review:null;
 if(enabled()!==true||v?.accountId!==accountId||v?.reservationId!==id||v?.status!=='PROTECTION_REVIEW_ONLY'||v.complete!==false||v.executionAllowed!==false)return deny();
 return {status:'PROTECTION_REVIEW_ONLY',executionAllowed:false};
 }catch{return deny();}
 };
}
