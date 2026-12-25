// Read-only adapter. RPC must be installed and audited separately.
export function createDemoRiskEvidenceReader({client,clock=Date.now}){
 return async accountId=>{
 if(typeof accountId!=='string'||!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(accountId))throw Error('INVALID_SCOPE');
 const {data,error}=await client.schema('public').rpc('binance_bot_demo_portfolio_evidence',{p_account:accountId});
 const now=clock();
 if(error||data?.accountId!==accountId||data.mode!=='SPOT_DEMO'||data.complete!==true||!Number.isSafeInteger(data.at)||data.at>now||now-data.at>15000)throw Error('EVIDENCE_UNAVAILABLE');
 return data;
 };
}
