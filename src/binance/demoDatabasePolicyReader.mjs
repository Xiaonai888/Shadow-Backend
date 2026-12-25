// Read-only authority. No timestamp synthesis or fallback policy.
export function createDemoDatabasePolicyReader({client,accountId,clock=Date.now}={}) {
 if(typeof client?.rpc!=='function'||typeof accountId!=='string')throw Error('INVALID_POLICY_READER');
 return async function readPolicy(scope){
  if(scope?.accountId!==accountId||!Number.isSafeInteger(scope.ledgerAt))throw Error('INVALID_SCOPE');
  const {data,error}=await client.rpc('binance_bot_read_research_policy',{p_account:accountId});
  const now=clock();
  if(error||!data||data.accountId!==accountId||data.researchOnly!==true||data.executionAllowed!==false||!Number.isSafeInteger(data.controlsAt)||data.controlsAt<scope.ledgerAt||data.controlsAt>now||now-data.controlsAt>15000)throw Error('POLICY_UNAVAILABLE');
  return data;
 };
}
