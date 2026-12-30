import {createProtectiveSellDatabaseRuntime} from './protectiveSellDatabaseRuntime.mjs';
import {createProtectiveSellWorkerHook} from './protectiveSellWorkerHook.mjs';
import {createProtectiveExitWorkerDispatchBridge} from './protectiveExitWorkerDispatchBridge.mjs';
// Optional isolated assembly; caller owns the existing scheduler. No start or submission.
export function createProtectiveSellWorkerAssembly({client,dispatch,readCandidate,enabled=()=>false,isolatedStaging=()=>false}={}){
 const active=()=>enabled()===true&&isolatedStaging()===true;
 const runtime=createProtectiveSellDatabaseRuntime({client,enabled:active,isolatedStaging:active});
 const hook=createProtectiveSellWorkerHook({runtime,readCandidate,enabled:active});
 return createProtectiveExitWorkerDispatchBridge({dispatch,hook,enabled:active,isolatedStaging:active});
}
