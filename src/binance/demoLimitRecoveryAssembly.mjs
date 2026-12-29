import {createDemoLimitRecoveryHandoff} from './demoLimitRecoveryHandoff.mjs';
import {createDemoLimitRecoveryReadback} from './demoLimitRecoveryReadback.mjs';
import {createDemoLimitDispatchRuntime} from './demoLimitDispatchRuntime.mjs';
import {createRecoveryRuntime} from './recoveryRuntime.mjs';

const UUID=/^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

// Existing prebuilt adapters may be injected by trusted server code.
// Readback is an observation, NEVER permission to trade or proof of
// protective continuation. No new worker, scheduler or HTTP endpoint.
export function createDemoLimitRecoveryAssembly({client,accountId,dispatch,recovery,enabled=()=>false}={}){
 if(typeof accountId!=='string'||!UUID.test(accountId)||
    typeof enabled!=='function'||typeof client?.schema!=='function'||
    typeof dispatch?.run!=='function'||typeof recovery?.run!=='function')
  throw Error('INVALID_SCOPE');
 const account=accountId.toLowerCase();
 const read=createDemoLimitRecoveryReadback(client);
 const scopedRecovery={run:id=>recovery.run(Object.freeze({accountId:account,reservationId:id}))};
 const handoff=createDemoLimitRecoveryHandoff({dispatch,recovery:scopedRecovery,enabled});
 return Object.freeze({async run(id){
  const outcome=await handoff.run(id);
  if(outcome.orderId!==id||outcome.executionAllowed!==false)return outcome;
  try{
   if(enabled()!==true)return outcome;
   const reservationState=await read({accountId:account,id});
   // Even RECONCILED only reports a database state; other orders can make
   // the central recovery's cached outcome look successful. Never claim it.
   return Object.freeze({...outcome,reservationState,executionAllowed:false});
  }catch{return Object.freeze({...outcome,reservationState:'UNAVAILABLE',executionAllowed:false});}
 }});
}

// Explicit trusted-server composition of the EXISTING isolated LIMIT runtime
// and the EXISTING central recovery. All three gates are OFF by default.
// SQL 193 authorization must still be reviewed; no SQL permission is granted.
// Never register this entrypoint on an automated timer or untrusted HTTP input.
export function createDemoLimitExecutionRecoveryEntrypoint({
 client,accountId,draftFor,readback,activeAccount,riskChecks,credentialsFor,vault,
 enabled=()=>false,dispatchEnabled=()=>false,recoveryEnabled=()=>false,
 fetcher=fetch,clock=Date.now,
}={}){
 if(typeof client?.schema!=='function'||typeof accountId!=='string'||!UUID.test(accountId)||
    typeof enabled!=='function'||typeof dispatchEnabled!=='function'||
    typeof recoveryEnabled!=='function'||typeof draftFor!=='function'||
    typeof readback!=='function'||typeof activeAccount?.current!=='function'||
    typeof riskChecks?.beforeSubmission!=='function'||typeof credentialsFor!=='function'||
    typeof vault?.open!=='function'||typeof fetcher!=='function'||typeof clock!=='function')
  throw Error('INVALID_LIMIT_RECOVERY_ENTRYPOINT');
 const gate=()=>{
  try{return enabled()===true&&dispatchEnabled()===true&&recoveryEnabled()===true;}
  catch{return false;}
 };
 const dispatch=createDemoLimitDispatchRuntime({client,accountId,draftFor,readback,
  activeAccount,riskChecks,credentialsFor,enabled:gate,fetcher,clock});
 const recovery=createRecoveryRuntime({client,vault,enabled:gate,fetcher,clock,
  atomicProtectiveRelease:true,
  terminalPartialLedgerEnabled:true,
  terminalPartialSettlementEnabled:true,
  terminalPartialSellEnabled:false});
 return createDemoLimitRecoveryAssembly({client,accountId,dispatch,recovery,enabled:gate});
}
