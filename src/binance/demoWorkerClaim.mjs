export function createDemoWorkerClaim(client){
 return async scheduledTime=>{
  if(!Number.isSafeInteger(scheduledTime)||scheduledTime<0)return false;
  const {data,error}=await client.schema('public').rpc('binance_bot_claim_demo_tick',{p_time:scheduledTime});
  if(error)throw Error('WORKER_CLAIM_FAILED');
  return data===true;
 };
}
