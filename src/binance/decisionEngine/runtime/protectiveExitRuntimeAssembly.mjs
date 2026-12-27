import {createProtectiveExitRuntimeCoordinator} from './protectiveExitRuntimeCoordinator.mjs';
// Accept already assembled trusted server-side dependencies. No request flags.
export function createProtectiveExitRuntimeAssembly({staging,handoff,history,enabled=()=>false,isolatedStaging=()=>false}={}){
 if(typeof enabled!=='function'||typeof isolatedStaging!=='function')throw Error('INVALID_SWITCH');
 return createProtectiveExitRuntimeCoordinator({staging,handoff,history,enabled:()=>enabled()===true&&isolatedStaging()===true});
}
