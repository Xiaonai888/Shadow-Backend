import test from 'node:test';import assert from 'node:assert/strict';
import {createExecutionStageAssembly as make} from './demoExecutionStageAssembly.mjs';import {fixture,draft} from './demoExecutionIntegrationFixture.mjs';
const build=x=>make({client:x.client,review:async()=>true,enabled:()=>true,isolatedStaging:()=>true});
test('lost committed reply remains held across restart',async()=>{const x=fixture({loseReply:true});assert.equal((await build(x).run(draft)).status,'RECONCILIATION_REQUIRED');const r=await build(x).inspect(draft);assert.equal(r.status,'UNRESOLVED_RECORD_HELD');assert.equal(r.executionAllowed,false);assert.equal(x.writes,1)});
test('read outage cannot authorize execution',async()=>{const x=fixture({failRead:true});const r=await build(x).run(draft);assert.equal(r.status,'RECONCILIATION_REQUIRED');assert.equal(r.retryAllowed,false);assert.equal(x.writes,1)});
