import {createRecoveryRuntime} from './recoveryRuntime.mjs';
import {createProtectiveSellClaimReader} from './decisionEngine/runtime/protectiveSellClaimReader.mjs';
import {createProtectiveSellRecoveryHandoff} from './decisionEngine/runtime/protectiveSellRecoveryHandoff.mjs';
// Explicit server-only recovery. No scheduler, submission or automatic activation.
export function createDemoProtectiveSellRecoveryAssembly({client,vault,enabled=()=>false,isolatedStaging=()=>false,fetcher=globalThis.fetch,clock=Date.now}={}){
 if(typeof client?.schema!=='function'||typeof vault?.open!=='function'||![enabled,isolatedStaging,fetcher,clock].every(x=>typeof x==='function'))throw Error('INVALID_SELL_RECOVERY_ASSEMBLY');
 let stopped=false;
 const active=()=>{try{return !stopped&&enabled()===true&&isolatedStaging()===true;}catch{return false;}};
 const recovery=createRecoveryRuntime({client,vault,enabled:active,fetcher,clock,atomicProtectiveRelease:true,terminalPartialLedgerEnabled:false,terminalPartialSettlementEnabled:false,terminalPartialSellEnabled:false});
 const handoff=createProtectiveSellRecoveryHandoff({readClaim:createProtectiveSellClaimReader({client,enabled:active}),recovery,enabled:active,isolatedStaging:active});
 return Object.freeze({run:handoff.run,revoke(){stopped=true;handoff.revoke();}});
}
