// Internal staging only. A claim is not an execution permit.
export function createDemoDispatchClaim({client,enabled=()=>false}={}) {
 if(typeof client?.rpc!=='function')throw Error('INVALID_CLIENT');
 return async ({accountId,id}={})=>{
  try {
   if(enabled()!==true)return 'DISABLED';
   if(!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(accountId)||!/^shd_[a-f0-9]{32}$/.test(id))return 'INVALID_SCOPE';
   const {data,error}=await client.rpc('binance_bot_claim_demo_dispatch',{p_account:accountId,p_id:id});
   return !error&&data===true&&enabled()===true?'CLAIMED_HELD':'RECONCILIATION_REQUIRED';
  }catch{return 'RECONCILIATION_REQUIRED';}
 };
}
