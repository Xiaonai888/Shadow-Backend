import test from 'node:test';
import assert from 'node:assert/strict';
import {launchDemoDatabaseWorker} from './demoDatabaseWorkerLauncher.mjs';
test('unsafe config never loads',async()=>{await assert.rejects(launchDemoDatabaseWorker({readConfig:()=>({enabled:true,mode:'LIVE',executionAllowed:true}),load(){assert.fail();}}),/UNSAFE_CONFIG/);});
test('failed start closes service',async()=>{let closed=0;await assert.rejects(launchDemoDatabaseWorker({readConfig:()=>({enabled:true,mode:'SPOT_DEMO',executionAllowed:false}),load:async()=>({start:async()=>false,close:async()=>{closed++;}})}),/WORKER_START_FAILED/);assert.equal(closed,1);});
