// Trusted backend-only observation of an existing pending SELL reservation.
// An RLS-hidden row, a database error or an ambiguous response NEVER means safe.
const UUID=/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;
const ORDER=/^shd_[a-f0-9]{32}$/;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;

export function createProtectiveSellReservationReader({client,enabled=()=>false}={}) {
 if(typeof client?.schema!=='function'||typeof enabled!=='function')
  throw Error('INVALID_SELL_RESERVATION_READER');
 const active=()=>{try{return enabled()===true;}catch{return false;}};
 return async (accountId,orderId,symbol)=>{
  if(!active()||typeof accountId!=='string'||!UUID.test(accountId)||
     typeof orderId!=='string'||!ORDER.test(orderId)||
     typeof symbol!=='string'||!SYMBOL.test(symbol))
   throw Error('SELL_RESERVATION_READ_BLOCKED');
  // Query by globally unique reservation id; never let an account filter hide
  // a mismatched owner and make it look as though a claim is absent.
  const reply=await client.schema('public').from('binance_bot_order_reservations')
   .select('id,account_id,symbol,side,state').eq('id',orderId).maybeSingle();
  if(!active()||!reply||reply.error||!Object.hasOwn(reply,'data'))
   throw Error('SELL_RESERVATION_UNVERIFIED');
  const row=reply.data;
  if(!row||row.id!==orderId||row.account_id!==accountId||
     row.symbol!==symbol||row.side!=='SELL'||
     !['RESERVED','UNKNOWN'].includes(row.state))
   throw Error('SELL_RESERVATION_SCOPE_MISMATCH');
  return Object.freeze({id:orderId,account_id:accountId,symbol,side:'SELL',state:row.state});
 };
}
