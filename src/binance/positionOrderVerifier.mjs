// Explicit verification only; never releases an execution lock.
export function createPositionOrderVerifier(client){
 return async ({accountId,reservationId}={})=>{
  if(typeof accountId!=='string'||!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(accountId)||typeof reservationId!=='string'||!/^shd_[0-9a-f]{32}$/.test(reservationId))return {status:'INVALID_SCOPE',executionAllowed:false};
  try{const {data,error}=await client.schema('public').rpc('binance_bot_verify_position_order',{p_account:accountId,p_reservation:reservationId});return {status:!error&&data===true?'VERIFIED':'RECONCILIATION_REQUIRED',executionAllowed:false};}catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}
 };
}
