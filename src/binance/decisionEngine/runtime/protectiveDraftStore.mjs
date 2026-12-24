const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const reservation=/^shd_[0-9a-f]{32}$/;
const symbolPattern=/^[A-Z0-9]{2,16}USDT$/;
const result=status=>Object.freeze({status,executionAllowed:false});
// Read only. No draft may authorize an order or arm protection.
export function createProtectiveDraftStore(client){
 return Object.freeze({async read({accountId,reservationId,symbol}={}){
  if(typeof accountId!=='string'||!uuid.test(accountId)||typeof reservationId!=='string'||!reservation.test(reservationId)||typeof symbol!=='string'||!symbolPattern.test(symbol))return result('INVALID_SCOPE');
  try{
   const {data,error}=await client.schema('public').from('binance_bot_protective_drafts').select('reservation_id,account_id,symbol').eq('reservation_id',reservationId).eq('account_id',accountId).eq('symbol',symbol).limit(1).maybeSingle();
   if(error)return result('STORAGE_UNAVAILABLE');
   if(!data)return result('DRAFT_MISSING');
   if(data.reservation_id!==reservationId||data.account_id!==accountId||data.symbol!==symbol)return result('SCOPE_MISMATCH');
   return result('DRAFT_PRESENT_NOT_ARMED');
  }catch{return result('STORAGE_UNAVAILABLE');}
 }});
}
