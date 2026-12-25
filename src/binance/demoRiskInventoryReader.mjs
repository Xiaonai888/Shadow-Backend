export function createDemoRiskInventoryReader({client,clock=Date.now}) {
 return async accountId=>{
  if(typeof accountId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(accountId))throw Error('INVALID_SCOPE');
  const {data,error}=await client.schema('public').rpc('binance_bot_demo_risk_inventory',{p_account:accountId});
  const now=clock();
  if(error||data?.accountId!==accountId||data.overflow!==false||!Number.isSafeInteger(data.at)||data.at>now||now-data.at>15000||!Array.isArray(data.positions)||data.positions.length>20)throw Error('INVENTORY_UNAVAILABLE');
  const seen=new Set();
  for(const p of data.positions){if(!/^[A-Z0-9]{2,16}USDT$/.test(p.symbol)||p.quote_asset!=='USDT'||p.base_asset+p.quote_asset!==p.symbol||seen.has(p.symbol)||typeof p.quantity!=='string'||!/^\d{1,30}(\.\d{1,18})?$/.test(p.quantity)||!/[1-9]/.test(p.quantity)||typeof p.cost_quote!=='string'||!/^\d{1,30}(\.\d{1,18})?$/.test(p.cost_quote))throw Error('INVALID_POSITION');seen.add(p.symbol);}
  return data;
 };
}
