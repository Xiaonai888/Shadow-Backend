import {createSharedRecovery} from './sharedRecovery.mjs';
import {createFillProbe} from './fillProbe.mjs';
import {createRecoveryCredentials} from './recoveryCredentials.mjs';
import {createRecoveryMarket} from './recoveryMarket.mjs';
// Explicit invocation only; never called by GET or a new scheduler.
// Do NOT enable atomicProtectiveRelease until SQL 118 passes staging verification.
export function createRecoveryRuntime({client,vault,enabled=()=>false,fetcher=fetch,
 clock=Date.now,atomicProtectiveRelease=false}){
 if(typeof atomicProtectiveRelease!=='boolean')throw Error('INVALID_PROTECTIVE_RELEASE_CONFIG');
 const recovery=createSharedRecovery({client,probe:createFillProbe({fetcher,clock}),
  credentialsFor:createRecoveryCredentials({client,vault}),
  marketFor:createRecoveryMarket({fetcher,clock}),clock,atomicProtectiveRelease});
 return Object.freeze({async run(){try{
  if(enabled()!==true)return {status:'DISABLED',executionAllowed:false};
  const r=await recovery.run();return {status:r.status,executionAllowed:false};
 }catch{return {status:'RECONCILIATION_REQUIRED',executionAllowed:false};}}});
}
