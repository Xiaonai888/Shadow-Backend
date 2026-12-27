// Explicit isolated-staging recovery handoff to existing SQL 118 atomic RPC.
// Mutates only the verified recovery/accounting state; NEVER submits an order.
// This module is NOT mounted, scheduled or enabled by default.
const ID=/^shd_[a-f0-9]{32}$/;
const UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SYMBOL=/^[A-Z0-9]{2,16}USDT$/;
const deny=status=>Object.freeze({status,executionAllowed:false,submitAllowed:false,
  retryAllowed:false,releaseAllowed:false});

/** All three switches MUST be trusted server-side functions, not request flags.
 * `approved` must verify an explicit operator/account-scoped staging authorization.
 * On ambiguous RPC outcome, hold forever in this instance: investigate SQL
 * state before manually deciding whether a subsequent call is safe.
 */
export function createProtectiveExitAtomicHandoff({client,preflight,
  enabled=()=>false,isolatedStaging=()=>false,approved=()=>false}={}){
  if(typeof client?.schema!=='function'||typeof preflight?.inspect!=='function'||
    typeof enabled!=='function'||typeof isolatedStaging!=='function'||
    typeof approved!=='function')throw Error('INVALID_ATOMIC_HANDOFF_DEPENDENCIES');
  let busy=false,attempted=false;
  const allowed=async scope=>{
    try{return enabled()===true&&isolatedStaging()===true&&
      (await approved(scope))===true;}catch{return false;}
  };
  return Object.freeze({async run(input={}){
    const {accountId,entryReservationId,exitReservationId,symbol}=input??{};
    if(typeof accountId!=='string'||!UUID.test(accountId)||!ID.test(entryReservationId??'')||
      !ID.test(exitReservationId??'')||entryReservationId===exitReservationId||
      !SYMBOL.test(symbol??''))return deny('INVALID_SCOPE');
    if(busy)return deny('HANDOFF_BUSY');
    if(attempted)return deny('MANUAL_RECONCILIATION_REQUIRED');
    busy=true;
    const scope=Object.freeze({accountId:accountId.toLowerCase(),entryReservationId,exitReservationId,symbol});
    try{
      if(!await allowed(scope))return deny('DISABLED');
      const pre=await preflight.inspect(scope);
      if(pre?.status!=='PROTECTIVE_EXIT_RECOVERY_PRECHECK_VERIFIED'||
         pre.executionAllowed!==false||pre.accountId!==scope.accountId||
         pre.entryReservationId!==scope.entryReservationId||
         pre.exitReservationId!==scope.exitReservationId||pre.symbol!==scope.symbol)
         return deny('PREFLIGHT_REJECTED');
      if(!await allowed(scope))return deny('DISABLED');
      attempted=true; // Before RPC: a lost response is never auto-retried.
      const {data,error}=await client.schema('public').rpc('binance_bot_release_and_continue_protective',{
        p_account:scope.accountId,p_reservation:scope.exitReservationId,
      });
      if(error||data!==true)return deny('ATOMIC_CONTINUATION_RECONCILIATION_REQUIRED');
      return deny('ATOMIC_CONTINUATION_REPORTED_AUDIT_REQUIRED');
    }catch{return deny(attempted?'ATOMIC_CONTINUATION_RECONCILIATION_REQUIRED':'HANDOFF_UNAVAILABLE');}
    finally{busy=false;}
  }});
}
