// Explicit staging opt-in. No submission or fallback to legacy reservation.
export function createDemoRiskProtectedReservation({client,enabled=()=>false}) {
 return async (intent,plan)=>{
  try {
   if(enabled()!==true || intent?.side!=='BUY' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(intent.accountId)||!/^shd_[0-9a-f]{32}$/.test(intent.id)||! /^(?:[A-Z0-9]{2,16})USDT$/.test(intent.symbol))return false;
   const values=[intent.quantity,plan?.entryPrice,plan?.stopPrice,plan?.targetPrice];
   if(!values.every(v=>typeof v==='string'&&/^\d{1,16}(\.\d{1,16})?$/.test(v)&&/[1-9]/.test(v)))return false;
   const {data,error}=await client.schema('public').rpc('binance_bot_reserve_demo_risk_protected',{p_account:intent.accountId,p_id:intent.id,p_symbol:intent.symbol,p_quantity:values[0],p_entry:values[1],p_stop:values[2],p_target:values[3]});
   return !error&&data===true;
  }catch{return false;}
 };
}
