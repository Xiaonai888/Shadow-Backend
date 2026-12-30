// Backend staging reader. An error is never equivalent to an absent claim.
export function createProtectiveSellClaimReader({client,enabled=()=>false}={}) {
 if(typeof client?.schema!=='function'||typeof enabled!=='function')throw Error('INVALID_CLAIM_READER');
 return async (accountId,orderId)=>{
  if(enabled()!==true||typeof accountId!=='string'||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(accountId)||typeof orderId!=='string'||! /^shd_[a-f0-9]{32}$/.test(orderId))throw Error('CLAIM_READ_BLOCKED');
  // Query by globally unique order ID, not account: mismatched ownership must fail closed.
  const reply=await client.schema('public').from('binance_bot_demo_dispatch_claim').select('order_id,account_id').eq('order_id',orderId).maybeSingle();
  if(enabled()!==true||!reply||reply.error||!Object.hasOwn(reply,'data'))throw Error('CLAIM_READ_UNVERIFIED');
  if(reply.data===null)return null;
  if(reply.data?.order_id!==orderId||reply.data?.account_id!==accountId)throw Error('CLAIM_SCOPE_MISMATCH');
  return Object.freeze({order_id:orderId,account_id:accountId});
 };
}
