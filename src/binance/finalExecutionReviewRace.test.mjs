import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutionStageAssembly} from './demoExecutionStageAssembly.mjs';
import {fixture,draft} from './demoExecutionIntegrationFixture.mjs';
test('revocation during independent review prevents reservation',async()=>{
 const x=fixture();let enabled=true;
 const runtime=createExecutionStageAssembly({client:x.client,enabled:()=>enabled,isolatedStaging:()=>true,review:async()=>{enabled=false;return true;}});
 const r=await runtime.run(draft);assert.equal(r.status,'REVIEW_BLOCKED');assert.equal(x.writes,0);assert.equal(r.executionAllowed,false);
});
