// Global reservation fence: no writes, no automatic release.
export function createDurablePendingReader(client){
 return async()=>{
  const {data,error}=await client.schema('public').from('binance_bot_order_reservations').select('id,account_id,state').in('state',['RESERVED','UNKNOWN']).limit(2);
  if(error||!Array.isArray(data)||data.length>1)throw Error('PENDING_UNAVAILABLE');
  if(!data.length)return 'CLEAR';
  const r=data[0];
  if(!/^shd_[a-f0-9]{32}$/.test(r?.id)||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(r?.account_id)||!['RESERVED','UNKNOWN'].includes(r.state))throw Error('INVALID_PENDING');
  return 'HELD';
 };
}
