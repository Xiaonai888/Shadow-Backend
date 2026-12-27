// Offline delivery inventory; no runtime or exchange access.
export const batchFiles=Object.freeze([
'finalIntegrationReadiness.mjs','finalIntegrationReadiness.test.mjs','finalIntegrationStatusCli.mjs','finalIntegrationStatusCli.test.mjs','FINAL_INTEGRATION_STAGING_HANDOFF.md',
'finalAccountMutationIsolation.test.mjs','finalOwnerSessionIsolation.test.mjs','finalProtectionRouteIsolation.integration.test.mjs','finalRecoveryCommandIsolation.test.mjs','finalRuntimeReadIsolation.test.mjs',
'finalExecutionReviewRace.test.mjs','finalExecutionConcurrentReview.test.mjs','finalExecutionHeldReplay.test.mjs','finalProtectedExecutionRevocation.test.mjs','finalProtectedExecutionFailure.test.mjs',
'finalWorkerScheduleDrain.test.mjs','finalWorkerServiceDrain.test.mjs','finalWorkerClaimBoundary.test.mjs','finalRecoveryPipelineBoundary.test.mjs','finalRecoveryConcurrentDrain.test.mjs',
'finalReleaseInventory.mjs','finalReleaseInventory.test.mjs','finalReleaseBoundary.test.mjs','finalReleaseInventoryCli.mjs','FINAL_RELEASE_OFFLINE_CHECKLIST.md']);
export function inspectInventory(exists){
 if(typeof exists!=='function')throw Error('INVALID_INVENTORY_CHECK');
 const missing=batchFiles.filter(name=>{try{return exists(name)!==true}catch{return true}});
 return Object.freeze({status:missing.length?'FILES_MISSING':'FILES_PRESENT',missing:Object.freeze(missing),expected:batchFiles.length,executionAllowed:false,testsVerified:false});
}
