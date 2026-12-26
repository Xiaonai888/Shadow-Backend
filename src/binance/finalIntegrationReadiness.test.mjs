import test from 'node:test';
import assert from 'node:assert/strict';
import {assessFinalIntegration,STAGING_CHECKS,TESTNET_CHECKS} from './finalIntegrationReadiness.mjs';
import {REQUIRED_CHECKS} from './demoOfflineReleaseGate.mjs';

const yes=names=>Object.fromEntries(names.map(name=>[name,true]));
const evidence=()=>({
 env:{},offlineEvidence:yes(REQUIRED_CHECKS),
 stagingEvidence:yes(STAGING_CHECKS),testnetEvidence:yes(TESTNET_CHECKS)
});

test('no claims: fails closed, reports all missing and no permission',()=>{
 const r=assessFinalIntegration();
 assert.equal(r.status,'OFFLINE_EVIDENCE_PENDING');
 assert.deepEqual(r.offlineMissing,REQUIRED_CHECKS);
 assert.deepEqual(r.stagingMissing,STAGING_CHECKS);
 assert.deepEqual(r.testnetMissing,TESTNET_CHECKS);
 assert.equal(r.executionAllowed,false);
 assert.equal(r.productionReady,false);
});
test('offline-only evidence leaves real staging and Testnet pending',()=>{
 const r=assessFinalIntegration({offlineEvidence:yes(REQUIRED_CHECKS)});
 assert.equal(r.status,'STAGING_EVIDENCE_PENDING');
 assert.equal(r.stagingMissing.length,STAGING_CHECKS.length);
 assert.equal(r.testnetMissing.length,TESTNET_CHECKS.length);
});
test('completed staging without Testnet remains blocked',()=>{
 const {testnetEvidence,...input}=evidence();
 const r=assessFinalIntegration({...input,testnetEvidence:{}});
 assert.equal(r.status,'TESTNET_EVIDENCE_PENDING');
 assert.equal(r.executionAllowed,false);
});
test('even every operator assertion requires separate security review',()=>{
 const r=assessFinalIntegration(evidence());
 assert.equal(r.status,'MANUAL_SECURITY_REVIEW_REQUIRED');
 assert.equal(r.evidenceOrigin,'OPERATOR_ASSERTED');
 assert.equal(r.productionReady,false);
 assert.equal(r.runtimeIndependentlyVerified,false);
 assert.equal(r.executionAllowed,false);
});
test('any enabled worker or recovery flag blocks claims of readiness',()=>{
 for(const key of ['SHADOW_BINANCE_WORKER_ENABLED','SHADOW_BINANCE_RECOVERY_ENABLED']){
  const input=evidence();input.env[key]='true';
  const r=assessFinalIntegration(input);
  assert.equal(r.status,'UNSAFE_RUNTIME_BLOCKED');
  assert.deepEqual(r.unsafeRuntimeFlags,[key]);
  assert.equal(r.executionAllowed,false);
 }
});
test('inherited properties and truthy strings never count as evidence',()=>{
 const input=evidence();
 input.stagingEvidence=Object.create(yes(STAGING_CHECKS));
 input.stagingEvidence.ownerLogin='true';
 input.offlineEvidence=Object.create(yes(REQUIRED_CHECKS));
 const r=assessFinalIntegration(input);
 assert.equal(r.status,'OFFLINE_EVIDENCE_PENDING');
 assert.deepEqual(r.offlineMissing,REQUIRED_CHECKS);
 assert.ok(r.stagingMissing.includes('ownerLogin'));
});
test('raw secrets are never included in report',()=>{
 const input=evidence();
 input.env.SHADOW_BINANCE_WORKER_SECRET='SUPER_PRIVATE_TEST_SECRET';
 input.stagingEvidence.rawSecret='SUPER_PRIVATE_TEST_SECRET';
 const result=JSON.stringify(assessFinalIntegration(input));
 assert.doesNotMatch(result,/SUPER_PRIVATE_TEST_SECRET/);
});
test('checklists and result cannot be mutated',()=>{
 assert.equal(Object.isFrozen(STAGING_CHECKS),true);
 const r=assessFinalIntegration();
 assert.equal(Object.isFrozen(r),true);
 assert.equal(Object.isFrozen(r.stagingMissing),true);
});

test('malformed operator evidence fails closed without raw errors',()=>{
 const r=assessFinalIntegration({env:null,offlineEvidence:null,stagingEvidence:null,testnetEvidence:null});
 assert.equal(r.status,'OFFLINE_EVIDENCE_PENDING');
 assert.equal(r.offlineMissing.length,REQUIRED_CHECKS.length);
 assert.equal(r.executionAllowed,false);
});
