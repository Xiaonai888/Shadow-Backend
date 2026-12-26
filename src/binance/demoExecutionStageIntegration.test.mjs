import test from 'node:test';import assert from 'node:assert/strict';
import {createExecutionStageAssembly as make} from './demoExecutionStageAssembly.mjs';
import {fixture,draft} from './demoExecutionIntegrationFixture.mjs';
const on=()=>true;const build=x=>make({client:x.client,review:async()=>true,enabled:on,isolatedStaging:on});
test('assembly disabled by default',async()=>{const x=fixture();const r=make({client:x.client,review:async()=>true});assert.equal((await r.run(draft)).status,'DISABLED');assert.equal(x.writes,0)});
test('actual assembly holds one of concurrent different decisions',async()=>{const x=fixture();const rs=await Promise.all(Array.from({length:12},(_,i)=>build(x).run({...draft,decisionId:'d-'+i})));assert.equal(rs.filter(r=>r.status==='HELD_FOR_REVIEW').length,1);for(const r of rs){assert.equal(r.executionAllowed,false);assert.equal(r.retryAllowed,false);assert.equal(r.releaseAllowed,false)}});
test('review rejection never writes',async()=>{const x=fixture();const r=make({client:x.client,review:async()=>false,enabled:on,isolatedStaging:on});assert.equal((await r.run(draft)).status,'REVIEW_BLOCKED');assert.equal(x.writes,0)});
