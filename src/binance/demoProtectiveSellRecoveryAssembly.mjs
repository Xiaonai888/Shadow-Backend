import {createRecoveryRuntime} from './recoveryRuntime.mjs';
import {createProtectiveSellClaimReader} from './decisionEngine/runtime/protectiveSellClaimReader.mjs';
import {createProtectiveSellReservationReader} from './decisionEngine/runtime/protectiveSellReservationReader.mjs';
import {createProtectiveSellRecoveryHandoff} from './decisionEngine/runtime/protectiveSellRecoveryHandoff.mjs';
// Explicit isolated recovery only. Partial settlement requires reviewed SQL 199.
// Both global dispatch claim and pending SELL reservation must match before run.
export function createDemoProtectiveSellRecoveryAssembly({client,vault,enabled=()=>false,isolatedStaging=()=>false,partialSellReviewed=false,fetcher=globalThis.fetch,clock=Date.now}={}){
 if(typeof client?.schema!=='function'||typeof vault?.open!=='function'||typeof partialSellReviewed!=='boolean'||![enabled,isolatedStaging,fetcher,clock].every(x=>typeof x==='function'))throw Error('INVALID_SELL_RECOVERY_ASSEMBLY');
 let stopped=false;
 const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
 const recovery=createRecoveryRuntime({client,vault,enabled:active,fetcher,clock,atomicProtectiveRelease:true,terminalPartialLedgerEnabled:partialSellReviewed,terminalPartialSettlementEnabled:partialSellReviewed,terminalPartialSellEnabled:partialSellReviewed});
 const handoff=createProtectiveSellRecoveryHandoff({
  readClaim:createProtectiveSellClaimReader({client,enabled:active}),
  readReservation:createProtectiveSellReservationReader({client,enabled:active}),
  recovery,enabled:active,isolatedStaging:active
 });
 return Object.freeze({run:handoff.run,revoke(){stopped=true;handoff.revoke();}});
}
