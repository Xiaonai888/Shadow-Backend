import {normalizePostPartialScope,postPartialHold,reviewPostPartialEvidence} from './protectiveExitPostPartialEvidence.mjs';

// One isolated read-only, account-scoped review. SQL 198 and SQL 199 verify
// the historical partial SELL receipt/ledger; no mutation or permission grant.
export function createProtectiveExitPostPartialReadback(client){
 if(typeof client?.schema!=='function')throw Error('INVALID_PARTIAL_READBACK_CLIENT');
 let busy=false;
 async function read(table,columns,filters){
  let query=client.schema('public').from(table).select(columns);
  for(const [key,value] of filters)query=query.eq(key,value);
  const {data,error}=await query.limit(2);
  if(error||!Array.isArray(data)||data.length>1)throw Error('UNAVAILABLE_OR_NONUNIQUE');
  return data;
 }
 return Object.freeze({async inspect(input={}){
  const scope=normalizePostPartialScope(input);if(!scope)return postPartialHold('INVALID_SCOPE');
  if(busy)return postPartialHold('BUSY');
  busy=true;
  try{
   const account=[['account_id',scope.accountId]],
     entry=[...account,['reservation_id',scope.entryReservationId]],
     exit=[...account,['exit_reservation_id',scope.exitReservationId]];
   const history=await read('binance_bot_protective_exit_history',
     'account_id,entry_reservation_id,exit_reservation_id,remaining_quantity::text,claim_snapshot',exit);
   const order=await read('binance_bot_order_reservations',
     'id,account_id,symbol,side,state,quantity::text',
     [...account,['id',scope.exitReservationId]]);
   const state=await read('binance_bot_protective_state',
     'reservation_id,account_id,symbol,quantity::text,last_trade_id::text,last_executed_at,armed_trade_id::text,armed_executed_at',entry);
   const position=await read('binance_bot_positions',
     'account_id,symbol,base_asset,quote_asset,quantity::text,last_trade_id::text,last_executed_at',
     [...account,['symbol',scope.symbol]]);
   const claims=await read('binance_bot_protective_exit_claims','entry_reservation_id,exit_reservation_id',
     [...account,['entry_reservation_id',scope.entryReservationId]]);
   if(history.length!==1||order.length!==1||state.length!==1||position.length!==1)
    return postPartialHold('EVIDENCE_MISSING');
   const {data:pending,error:pendingError}=await client.schema('public').rpc('binance_bot_pending_order');
   if(pendingError||!Array.isArray(pending)||pending.length!==0)
    return postPartialHold('UNRESOLVED_ORDER_PRESENT');
   const {data:verified,error:verifyError}=await client.schema('public').rpc(
     'binance_bot_verify_settled_partial_sell',{
       p_account:scope.accountId,p_reservation:scope.exitReservationId});
   if(verifyError||verified!==true)return postPartialHold('SELL_LEDGER_NOT_VERIFIED');
   return reviewPostPartialEvidence(scope,{history:history[0],order:order[0],state:state[0],
    position:position[0],claims,pending,settledVerified:true});
  }catch{return postPartialHold('READBACK_UNAVAILABLE');}
  finally{busy=false;}
 }});
}
