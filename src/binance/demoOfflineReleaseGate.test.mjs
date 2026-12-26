import test from 'node:test';
import assert from 'node:assert/strict';
import {evaluateOfflineRelease,REQUIRED_CHECKS} from './demoOfflineReleaseGate.mjs';
test('missing evidence fails closed',()=>assert.equal(evaluateOfflineRelease().missing.length,6));
test('all checks still require testnet and forbid execution',()=>{const r=evaluateOfflineRelease(Object.fromEntries(REQUIRED_CHECKS.map(k=>[k,true])));assert.equal(r.status,'OFFLINE_READY');assert.equal(r.testnetRequired,true);assert.equal(r.executionAllowed,false);});
test('inherited and truthy evidence rejected',()=>{assert.equal(evaluateOfflineRelease(Object.create({sqlCatalog:true})).missing.length,6);assert.equal(evaluateOfflineRelease({sqlCatalog:'true'}).missing.length,6);});
