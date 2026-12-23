export function createOrderReservationStore(client){
 const rpc=async(name,args)=>{const {data,error}=await client.schema('public').rpc(name,args);if(error)throw Error('ORDER_RESERVATION_FAILED');return data;};
 return Object.freeze({reserve: intent=>rpc('binance_bot_reserve_order',{p_account:intent.accountId,p_id:intent.id,p_symbol:intent.symbol,p_side:intent.side,p_quantity:intent.quantity}),async resolve(id,state){if(!['RECONCILED','UNKNOWN'].includes(state))throw Error('INVALID_STATE');return rpc('binance_bot_resolve_order',{p_id:id,p_state:state});}});
}
