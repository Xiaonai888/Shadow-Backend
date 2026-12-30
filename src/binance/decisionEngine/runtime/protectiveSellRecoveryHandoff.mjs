import {protectiveSellRecoveryScope} from './protectiveSellRecoveryScope.mjs';
// Explicit trusted-server handoff to the existing scoped recovery runtime.
// Never schedule automatically; recovery may reconcile durable ledger state.
export function createProtectiveSellRecoveryHandoff({readClaim,recovery,enabled=()=>false,isolatedStaging=()=>false}={}){
 if(typeof readClaim!=='function'||typeof recovery?.run!=='function'||typeof enabled!=='function'||typeof isolatedStaging!=='function')throw Error('INVALID_RECOVERY_HANDOFF');
 let stopped=false,busy=false;
 const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
 const result=status=>Object.freeze({status,executionAllowed:false});
 return Object.freeze({revoke(){stopped=true;},async run(input){
  if(!active()||busy)return result('DISABLED_OR_BUSY');
  let scope;try{scope=protectiveSellRecoveryScope(input);}catch{return result('INVALID_SCOPE');}
  if(!scope)return result('INVALID_SCOPE');
  busy=true;
  try{
   const claim=await readClaim(scope.accountId,scope.reservationId);
   if(!active()||claim?.account_id!==scope.accountId||claim?.order_id!==scope.reservationId)return result('CLAIM_UNVERIFIED');
   const outcome=await recovery.run(scope);
   if(!active()||outcome?.executionAllowed!==false||typeof outcome.status!=='string'||!/^[A-Z_]{1,48}$/.test(outcome.status))return result('RECONCILIATION_REQUIRED');
   return result(outcome.status);
  }catch{return result('RECONCILIATION_REQUIRED');}finally{busy=false;}
 }});
}
