import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoScheduledResearchRuntime} from './demoScheduledResearchRuntime.mjs';
import {createDemoScheduledResearchShutdown} from './demoScheduledResearchShutdown.mjs';
test('disabled scheduler does not allocate timer',()=>{const r=createDemoScheduledResearchRuntime({host:async()=>{},env:{},setTimer(){throw Error('unexpected timer');}});assert.equal(r.start(),false);assert.equal(r.status().running,false);});
test('enabled scheduler starts once and stops',async()=>{let count=0;const env={SHADOW_BINANCE_SCHEDULE_ENABLED:'true',SHADOW_BINANCE_WORKER_ENABLED:'true',SHADOW_BINANCE_DEMO_ENABLED:'true'};const r=createDemoScheduledResearchRuntime({host:async()=>{},env,setTimer(){count++;return 1;},clearTimer(){count--;}});assert.equal(r.start(),true);assert.equal(r.start(),false);assert.equal(count,1);await r.stop();assert.equal(count,0);});
test('shutdown is idempotent',async()=>{let calls=0;const stop=createDemoScheduledResearchShutdown({scheduler:{async stop(){calls++;}}});await Promise.all([stop(),stop()]);assert.equal(calls,1);});
