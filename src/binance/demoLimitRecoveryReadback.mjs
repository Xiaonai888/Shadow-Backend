// Read-only observation. RECONCILED is not proof of protective continuation.
export function createDemoLimitRecoveryReadback(client){
 if(typeof client?.schema!=='function')throw Error('INVALID_CLIENT');
 return async ({accountId,id}={})=>{
  if(typeof accountId!=='string'||!/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(accountId)||typeof id!=='string'||!/^shd_[0-9a-f]{32}$/.test(id))return 'UNAVAILABLE';
  try{
   const {data,error}=await client.schema('public').from('binance_bot_order_reservations').select('id,account_id,side,state').eq('account_id',accountId.toLowerCase()).eq('id',id).limit(2);
   if(error||!Array.isArray(data)||data.length!==1)return 'UNAVAILABLE';
   const r=data[0];
   if(r.id!==id||r.account_id!==accountId.toLowerCase()||r.side!=='BUY')return 'UNAVAILABLE';
   return ['RESERVED','UNKNOWN','RECONCILED'].includes(r.state)?r.state:'UNAVAILABLE';
  }catch{return 'UNAVAILABLE';}
 };
}
