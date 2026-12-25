import test from 'node:test';
import assert from 'node:assert/strict';
import {launchDemoDatabaseWorker} from './demoDatabaseWorkerLauncher.mjs';
const readConfig=()=>({enabled:true,mode:'SPOT_DEMO',executionAllowed:false});
test('disabled never loads credentials',async()=>{assert.equal((await launchDemoDatabaseWorker({readConfig:()=>({enabled:false}),load(){assert.fail();}})).status,'DISABLED');});
test('explicit start and close',async()=>{let closed=0;const r=await launchDemoDatabaseWorker({readConfig,load:async()=>({start:async()=>true,close:async()=>{closed++;}})});assert.equal(r.status,'RUNNING');await r.close();assert.equal(closed,1);});
