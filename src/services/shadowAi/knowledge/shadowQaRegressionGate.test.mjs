import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadowQaRegressionGate} from './shadowQaRegressionGate.service.js'
import {createShadowQaPlayground} from './shadowQaPlayground.service.js'
import {createShadowQaIndex} from './shadowQaIndex.js'

const entry={id:'11111111-1111-4111-8111-111111111111',scope:'general',language:'en',question:'How to start?',variants:[],answer_kind:'informational',answer:'Create an account.',live_topic:null}
const expected={id:'start',scope:entry.scope,language:entry.language,question:entry.question,expected_kind:'answer',accepted_answers:[entry.answer],critical:true}
function setup({cases=[expected],current=2}={}){
  const baseline={version:current,entries:[entry]},prior={version:1,entries:[entry]};let writes=0
  const admin={read:async v=>v===1?prior:baseline,publish:async(id,p)=>{writes++;return {version:p.expected_version+1,changed:true}},rollback:async(id,p)=>{writes++;return {version:p.expected_version+1,changed:true}}}
  const playground=createShadowQaPlayground({localAnswer:()=>({kind:'unknown',allow_knowledge:true}),qaCache:{getIndex:()=>createShadowQaIndex(baseline)}})
  return {gate:createShadowQaRegressionGate({qaAdmin:admin,playground,loadApprovedCases:async()=>cases}),writes:()=>writes}
}
test('verified candidate passes before write',async()=>{const x=setup();const result=await x.gate.publish('owner',{expected_version:2,entries:[entry]});assert.equal(result.regression.passed,true);assert.equal(result.regression.case_count,1);assert.equal(x.writes(),1)})
test('critical regression prevents publish',async()=>{const x=setup();await assert.rejects(x.gate.publish('owner',{expected_version:2,entries:[{...entry,answer:'Wrong'}]}),{code:'SHADOW_AI_QA_REGRESSION'});assert.equal(x.writes(),0)})
test('no approved critical dataset fails closed',async()=>{for(const cases of [[],[{...expected,critical:false}]]){const x=setup({cases});await assert.rejects(x.gate.publish('owner',{expected_version:2,entries:[entry]}),{code:'SHADOW_AI_QA_GATE_UNAVAILABLE'});assert.equal(x.writes(),0)}})
test('client cannot replace approved cases',async()=>{const x=setup();await assert.rejects(x.gate.publish('owner',{expected_version:2,entries:[entry],cases:[expected]}),{code:'SHADOW_AI_QA_INVALID'});assert.equal(x.writes(),0)})
test('stale version cannot publish',async()=>{const x=setup();await assert.rejects(x.gate.publish('owner',{expected_version:1,entries:[entry]}),{code:'SHADOW_AI_QA_CONFLICT'});assert.equal(x.writes(),0)})
test('rollback is also regression gated',async()=>{const x=setup();await x.gate.rollback('owner',{expected_version:2,source_version:1});assert.equal(x.writes(),1)})
