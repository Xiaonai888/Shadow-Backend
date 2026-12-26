import {auditOfflineEnvironment} from './demoOfflineEnvironmentAudit.mjs';
import {evaluateOfflineRelease} from './demoOfflineReleaseGate.mjs';

// Manual staging checklist, not a trading authority or a worker initializer.
// Evidence is supplied by an operator; this module does NOT independently verify it.
export const STAGING_CHECKS=Object.freeze([
 'ownerLogin','passkeyUnlock','accountListAndSelection','statusRead',
 'nonOwnerDenied','invalidGrantDenied','safeModeDenied','rateLimit429',
 'secretRedaction','workerSignalDrain','workerClaimConcurrency','policyExpiry',
 'postgresReservationFence','protectedExecutionReadback','recoveryExactlyOnce'
]);
export const TESTNET_CHECKS=Object.freeze([
 'publicMarketData','signedAccountReadOnly','knownPendingRecovery',
 'fillPositionConsistency','protectiveAtomicRelease'
]);

const cleanObject=value=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value:{};
const isExplicitTrue=(source,key)=>source!==null&&typeof source==='object'&&
 Object.hasOwn(source,key)&&source[key]===true;
const missingFrom=(keys,source)=>Object.freeze(keys.filter(key=>!isExplicitTrue(source,key)));

export function assessFinalIntegration({env={},offlineEvidence={},stagingEvidence={},testnetEvidence={}}={}){
 const environment=auditOfflineEnvironment(cleanObject(env));
 const offline=evaluateOfflineRelease(cleanObject(offlineEvidence));
 const stagingMissing=missingFrom(STAGING_CHECKS,stagingEvidence);
 const testnetMissing=missingFrom(TESTNET_CHECKS,testnetEvidence);
 let status='MANUAL_SECURITY_REVIEW_REQUIRED';
 if(environment.status!=='DISABLED')status='UNSAFE_RUNTIME_BLOCKED';
 else if(offline.status!=='OFFLINE_READY')status='OFFLINE_EVIDENCE_PENDING';
 else if(stagingMissing.length)status='STAGING_EVIDENCE_PENDING';
 else if(testnetMissing.length)status='TESTNET_EVIDENCE_PENDING';
 // Even fully asserted evidence cannot authorize execution or certify production.
 return Object.freeze({
  status,
  researchOnly:true,
  executionAllowed:false,
  productionReady:false,
  runtimeIndependentlyVerified:false,
  evidenceOrigin:'OPERATOR_ASSERTED',
  testnetRequired:true,
  unsafeRuntimeFlags:environment.unsafe,
  offlineMissing:offline.missing,
  stagingMissing,
  testnetMissing
 });
}
