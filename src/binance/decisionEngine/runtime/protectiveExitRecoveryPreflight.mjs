// Explicit server-side, read-only evidence check before SQL 118 continuation.
// Authorize the account before calling. Never accept browser-owned records.
import {parseDecimal} from '../core/decimal.mjs';
import {createPositionOrderVerifier} from '../../positionOrderVerifier.mjs';

const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ID=/^shd_[a-f0-9]{32}$/;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const deny=status=>Object.freeze({status,executionAllowed:false,submitAllowed:false,
  releaseAllowed:false,retryAllowed:false});

/** Exactly two bounded SELECTs and one existing read-only verification RPC.
 * This is an observation, not a lock: SQL 118 must independently re-check
 * under advisory locks. Never authorize submission based on this result.
 */
export function createProtectiveExitRecoveryPreflight(client){
  if(typeof client?.schema!=='function')throw Error('INVALID_PREFLIGHT_CLIENT');
  const verify=createPositionOrderVerifier(client);
  let busy=false;
  async function one(table,columns,scope,extra){
    let q=client.schema('public').from(table).select(columns)
      .eq('account_id',scope.accountId).eq('symbol',scope.symbol);
    for(const [key,val] of extra)q=q.eq(key,val);
    const {data,error}=await q.limit(2);
    if(error||!Array.isArray(data))return {error:true};
    return {row:data.length===1?data[0]:null,count:data.length};
  }
  return Object.freeze({async inspect(input={}){
    const {accountId,entryReservationId,exitReservationId,symbol}=input??{};
    if(typeof accountId!=='string'||!UUID.test(accountId)||
       !ID.test(entryReservationId??'')||!ID.test(exitReservationId??'')||
       entryReservationId===exitReservationId||!SYMBOL.test(symbol??''))return deny('INVALID_SCOPE');
    if(busy)return deny('PREFLIGHT_BUSY');
    busy=true;
    try{
      const scope=Object.freeze({accountId:accountId.toLowerCase(),entryReservationId,exitReservationId,symbol});
      const r=await one('binance_bot_order_reservations',
        'id,account_id,symbol,side,state,quantity',scope,[['id',exitReservationId],['side','SELL']]);
      if(r.error)return deny('ORDER_READ_UNAVAILABLE');
      if(r.count!==1)return deny('ORDER_NOT_UNIQUE');
      const c=await one('binance_bot_protective_exit_claims',
        'entry_reservation_id,exit_reservation_id,account_id,symbol,quantity',scope,
        [['entry_reservation_id',entryReservationId],['exit_reservation_id',exitReservationId]]);
      if(c.error)return deny('CLAIM_READ_UNAVAILABLE');
      if(c.count!==1)return deny('CLAIM_NOT_UNIQUE');
      const order=r.row,claim=c.row;
      if(order?.id!==exitReservationId||order.account_id!==scope.accountId||
        order.symbol!==symbol||order.side!=='SELL'||order.state!=='RECONCILED'||
        claim?.entry_reservation_id!==entryReservationId||
        claim.exit_reservation_id!==exitReservationId||claim.account_id!==scope.accountId||
        claim.symbol!==symbol)return deny('EVIDENCE_MISMATCH');
      try{
        if(typeof order.quantity!=='string'||typeof claim.quantity!=='string'||
          parseDecimal(order.quantity)<=0n||
          parseDecimal(order.quantity)!==parseDecimal(claim.quantity))return deny('QUANTITY_MISMATCH');
      }catch{return deny('QUANTITY_MISMATCH');}
      const evidence=await verify({accountId:scope.accountId,reservationId:exitReservationId});
      if(evidence?.status!=='VERIFIED'||evidence.executionAllowed!==false)
        return deny('LEDGER_VERIFICATION_REQUIRED');
      return Object.freeze({...deny('PROTECTIVE_EXIT_RECOVERY_PRECHECK_VERIFIED'),...scope});
    }catch{return deny('PREFLIGHT_UNAVAILABLE');}
    finally{busy=false;}
  }});
}
