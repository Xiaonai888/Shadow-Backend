export function createOrderRecoveryStore(client){
 const rpc=async(name,args={})=>{const {data,error}=await client.schema('public').rpc(name,args);if(error)throw Error('RECOVERY_STORE_FAILED');return data;};
 return {pending:()=>rpc('binance_bot_pending_order'),markUnknown:id=>rpc('binance_bot_resolve_order',{p_id:id,p_state:'UNKNOWN'})};
}
