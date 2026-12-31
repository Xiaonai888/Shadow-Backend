import {protectiveSellRecoveryScope} from './protectiveSellRecoveryScope.mjs';
// Explicit staging-only handoff. Two separate durable readbacks must agree
// before the EXISTING central recovery is invoked. No exchange submitter.
export function createProtectiveSellRecoveryHandoff({
 readClaim,readReservation,recovery,enabled=()=>false,isolatedStaging=()=>false
}={}){
 if(typeof readClaim!=='function'||typeof readReservation!=='function'||
    typeof recovery?.run!=='function'||typeof enabled!=='function'||
    typeof isolatedStaging!=='function')throw Error('INVALID_RECOVERY_HANDOFF');
 let stopped=false,busy=false;
 const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
 const result=status=>Object.freeze({status,executionAllowed:false});
 return Object.freeze({
  revoke(){stopped=true;},
  async run(input){
   if(!active()||busy)return result('DISABLED_OR_BUSY');
   let scope,symbol;
   try{
    const snapshot={accountId:input?.accountId,plan:{...input?.plan},held:{...input?.held}};
    scope=protectiveSellRecoveryScope(snapshot);symbol=snapshot.plan.symbol;
   }catch{return result('INVALID_SCOPE');}
   if(!scope)return result('INVALID_SCOPE');
   busy=true;
   try{
    const claim=await readClaim(scope.accountId,scope.reservationId);
    if(!active()||claim?.account_id!==scope.accountId||
       claim?.order_id!==scope.reservationId)return result('CLAIM_UNVERIFIED');
    // Existing durable reservation must still be pending, SELL and same symbol.
    const reservation=await readReservation(scope.accountId,scope.reservationId,symbol);
    if(!active()||reservation?.id!==scope.reservationId||
       reservation.account_id!==scope.accountId||reservation.symbol!==symbol||
       reservation.side!=='SELL'||!['RESERVED','UNKNOWN'].includes(reservation.state))
     return result('RESERVATION_UNVERIFIED');
    if(!active())return result('DISABLED_OR_BUSY');
    // The central recovery independently reads its own pending row and scope.
    // No fallback to unscoped run, automatic retry or legacy BUY route.
    const outcome=await recovery.run(Object.freeze({...scope,symbol,side:'SELL'}));
    if(!active()||outcome?.executionAllowed!==false||typeof outcome.status!=='string'||
       !/^[A-Z_]{1,48}$/.test(outcome.status))return result('RECONCILIATION_REQUIRED');
    return result(outcome.status);
   }catch{return result('RECONCILIATION_REQUIRED');}
   finally{busy=false;}
  }
 });
}
