import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutionStageAssembly} from './demoExecutionStageAssembly.mjs';
import {fixture,draft} from './demoExecutionIntegrationFixture.mjs';
test('held reservation cannot be replayed in same runtime',async()=>{
 const x=fixture();const runtime=createExecutionStageAssembly({client:x.client,enabled:()=>true,isolatedStaging:()=>true,review:async()=>true});
 assert.equal((await runtime.run(draft)).status,'HELD_FOR_REVIEW');
 const r=await runtime.run({...draft,decisionId:'other'});assert.equal(r.status,'RECONCILIATION_REQUIRED');assert.equal(r.retryAllowed,false);assert.equal(r.releaseAllowed,false);assert.equal(x.writes,1);
});
