// Diagnostic only: a separate RPC transaction cannot authorize a reservation.
export function createDemoRiskAtomicReader({client}) {
 return async intent => {
  try {
   if (!intent || intent.side !== 'BUY' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(intent.accountId) || !/^[A-Z0-9]{2,16}USDT$/.test(intent.symbol) || typeof intent.quantity !== 'string' || !/^\d{1,16}(\.\d{1,16})?$/.test(intent.quantity) || !/[1-9]/.test(intent.quantity)) return false;
   const {data,error}=await client.schema('public').rpc('binance_bot_demo_atomic_risk_check',{p_account:intent.accountId,p_symbol:intent.symbol,p_quantity:intent.quantity});
   return !error && data===true;
  } catch {return false;}
 };
}
