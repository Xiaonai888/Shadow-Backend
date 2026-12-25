export function createDemoRiskReservedEvidenceReader({client,clock=Date.now}){
 return async intent=>{
 if(!intent?.accountId||!intent.id||!intent.symbol)throw Error('INVALID_SCOPE');
 const {data,error}=await client.schema('public').rpc('binance_bot_demo_reserved_risk_evidence',{p_account:intent.accountId,p_reservation:intent.id,p_symbol:intent.symbol});
 const now=clock();
 if(error||data?.accountId!==intent.accountId||data.reservationId!==intent.id||data.symbol!==intent.symbol||data.mode!=='SPOT_DEMO'||data.complete!==true||!Number.isSafeInteger(data.at)||data.at>now||now-data.at>15000)throw Error('RESERVED_EVIDENCE_UNAVAILABLE');
 return data;
 };
}
