import test from 'node:test';
import assert from 'node:assert/strict';
import {createExecutionStageAssembly} from './demoExecutionStageAssembly.mjs';
import {fixture,draft} from './demoExecutionIntegrationFixture.mjs';
test('pending review blocks concurrent decision on same runtime',async()=>{
 const x=fixture();let release;const wait=new Promise(r=>{release=r});
 const runtime=createExecutionStageAssembly({client:x.client,enabled:()=>true,isolatedStaging:()=>true,review:()=>wait});
 const first=runtime.run(draft);try{assert.equal((await runtime.run({...draft,decisionId:'other'})).status,'BUSY');assert.equal(x.writes,0);}finally{release(false);await first;}
 assert.equal(x.writes,0);
});
