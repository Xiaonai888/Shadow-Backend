// Read-only release evidence. Never authorizes trading or starts a worker.
export const REQUIRED_CHECKS=Object.freeze(['sqlCatalog','offlineRegression','ownerAuthorization','rateLimit','secretRedaction','disabledRuntime']);
export function evaluateOfflineRelease(evidence={}){
 const missing=REQUIRED_CHECKS.filter(k=>!Object.hasOwn(evidence,k)||evidence[k]!==true);
 return Object.freeze({status:missing.length?'OFFLINE_PENDING':'OFFLINE_READY',missing:Object.freeze(missing),testnetRequired:true,executionAllowed:false});
}
