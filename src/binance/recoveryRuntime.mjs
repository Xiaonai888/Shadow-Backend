import {createSharedRecovery} from './sharedRecovery.mjs';
import {createFillProbe} from './fillProbe.mjs';
import {createRecoveryCredentials} from './recoveryCredentials.mjs';
import {createRecoveryMarket} from './recoveryMarket.mjs';
// Explicit invocation only. All settlement switches remain off by default.
export function createRecoveryRuntime({client,vault,enabled=()=>false,fetcher=fetch,
 clock=Date.now,atomicProtectiveRelease=false,terminalPartialLedgerEnabled=false,
 terminalPartialSettlementEnabled=false,terminalPartialSellEnabled=false}){
 if(typeof enabled!=='function'||[atomicProtectiveRelease,terminalPartialLedgerEnabled,terminalPartialSettlementEnabled,terminalPartialSellEnabled].some(v=>typeof v!=='boolean'))throw Error('INVALID_RECOVERY_CONFIG');
 const recovery=createSharedRecovery({client,probe:createFillProbe({fetcher,clock}),
 credentialsFor:createRecoveryCredentials({client,vault}),marketFor:createRecoveryMarket({fetcher,clock}),clock,atomicProtectiveRelease,terminalPartialLedgerEnabled,terminalPartialSettlementEnabled,terminalPartialSellEnabled});
 return Object.freeze({async run(scope){try{
  if(enabled()!==true)return {status:'DISABLED',executionAllowed:false};
  const r=await recovery.run(scope);return {status:r.status,executionAllowed:false,...(r.reviewStatus?{reviewStatus:r.reviewStatus}:{})};
 }catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}}});
}
