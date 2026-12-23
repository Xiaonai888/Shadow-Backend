// Trusted server only. No order submission, polling or automatic retry.
export function createVerifiedOrderRelease(client){
 return async ({accountId,reservationId}={})=>{
  if(typeof accountId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)||typeof reservationId!=='string'||!/^shd_[0-9a-f]{32}$/.test(reservationId))return {status:'INVALID_SCOPE',executionAllowed:false};
  try{const {data,error}=await client.schema('public').rpc('binance_bot_release_verified_order',{p_account:accountId,p_reservation:reservationId});return {status:!error&&data===true?'RELEASED':'RECONCILIATION_REQUIRED',executionAllowed:false};}catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}
 };
}
