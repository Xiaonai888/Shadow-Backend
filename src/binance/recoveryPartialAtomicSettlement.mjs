// Explicit staging adapter. No exchange submission, fallback or automatic retry.
export function createPartialAtomicSettlement({client,enabled=()=>false}={}) {
 if(typeof client?.schema!=='function'||typeof enabled!=='function')throw Error('INVALID_SETTLEMENT_CONFIG');
 let busy=false; const attempted=new Set();
 const result=status=>Object.freeze({status,executionAllowed:false});
 return async ({reservation,ledger}={})=>{
  try {
   if(enabled()!==true)return result('DISABLED');
   if(busy)return result('BUSY');
   if(!reservation||typeof reservation.id!=='string'||!/^shd_[a-f0-9]{32}$/.test(reservation.id)||typeof reservation.account_id!=='string'||! /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(reservation.account_id)||!['BUY','SELL'].includes(reservation.side)||!['RESERVED','UNKNOWN'].includes(reservation.state)||ledger?.status!=='PARTIAL_LEDGER_RECORDED_HELD'||ledger.executionAllowed!==false||ledger.safeToRelease!==false)return result('RECONCILIATION_REQUIRED');
   if(attempted.has(reservation.id)||attempted.size>=1000)return result('RECONCILIATION_REQUIRED');
   busy=true; attempted.add(reservation.id);
   try {
    const {data,error}=await client.schema('public').rpc('binance_bot_settle_terminal_partial',{p_account:reservation.account_id,p_reservation:reservation.id});
    return result(!error&&data===true?'RELEASED':'RECONCILIATION_REQUIRED');
   }finally{busy=false;}
  }catch{return result('RECONCILIATION_REQUIRED');}
 };
}
