import test from 'node:test';
import assert from 'node:assert/strict';
import {assessFinalIntegration,STAGING_CHECKS,TESTNET_CHECKS} from './finalIntegrationReadiness.mjs';
import {REQUIRED_CHECKS} from './demoOfflineReleaseGate.mjs';
const yes=keys=>Object.fromEntries(keys.map(k=>[k,true]));
const complete=()=>({offlineEvidence:yes(REQUIRED_CHECKS),stagingEvidence:yes(STAGING_CHECKS),testnetEvidence:yes(TESTNET_CHECKS)});
test('every missing staging or testnet check blocks completion',()=>{for(const [group,keys,status] of [['stagingEvidence',STAGING_CHECKS,'STAGING_EVIDENCE_PENDING'],['testnetEvidence',TESTNET_CHECKS,'TESTNET_EVIDENCE_PENDING']])for(const key of keys){const input=complete();delete input[group][key];const r=assessFinalIntegration(input);assert.equal(r.status,status);assert.equal(r.executionAllowed,false);}});
test('all five runtime flags override asserted evidence',()=>{for(const key of ['SHADOW_BINANCE_WORKER_ENABLED','SHADOW_BINANCE_DEMO_ENABLED','SHADOW_BINANCE_SCHEDULE_ENABLED','SHADOW_BINANCE_PROCESS_OWNER_ENABLED','SHADOW_BINANCE_RECOVERY_ENABLED']){const r=assessFinalIntegration({...complete(),env:{[key]:'true'}});assert.equal(r.status,'UNSAFE_RUNTIME_BLOCKED');assert.equal(r.productionReady,false);}});
