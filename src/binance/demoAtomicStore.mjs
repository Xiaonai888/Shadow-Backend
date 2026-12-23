import {orderIntent} from './orderIntent.mjs';
export function createDemoAtomicStore(client){
 return Object.freeze({async reserve(input){const i=orderIntent(input);const {data,error}=await client.schema('public').rpc('binance_bot_reserve_demo_guarded',{p_account:i.accountId,p_id:i.id,p_symbol:i.symbol,p_side:i.side,p_quantity:i.quantity});if(error)throw Error('GUARDED_RESERVATION_FAILED');return data===true;}});
}
