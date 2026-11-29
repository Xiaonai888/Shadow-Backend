import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowQaPlayground } from './shadowQaPlayground.service.js'
import { createShadowQaIndex } from './shadowQaIndex.js'
import { normalizeShadowQaEvaluation } from './shadowQaEvaluation.js'

const id='11111111-1111-4111-8111-111111111111'
const input={scope:'general',language:'en',question:'How to begin?'}
const entry={id,...input,variants:[],answer_kind:'informational',answer:'Create an account.',live_topic:null}
const baseline={version:1,entries:[entry]}
const good={id:'known',...input,expected_kind:'answer',accepted_answers:[entry.answer],critical:true}
const unknown={id:'unknown',...input,question:'Not in knowledge?',expected_kind:'unknown',critical:false}
const setup=({localAnswer=()=>({kind:'unknown',allow_knowledge:true}),read=()=>createShadowQaIndex(baseline)}={})=>{let reads=0;return {service:createShadowQaPlayground({localAnswer,qaCache:{getIndex:()=>{reads++;return read()}}}),reads:()=>reads}}
test('local test uses no Q&A index and never invents database metrics',async()=>{const x=setup();const r=await x.service.test({...input,mode:'local_only'});assert.equal(r.kind,'unknown');assert.equal(x.reads(),0);assert.equal(r.qa_index_accesses,0);assert.equal(r.database_requests,null);assert.equal(r.external_requests,null)})
test('full test returns verified answer with source',async()=>{const x=setup();const r=await x.service.test({...input,mode:'full_knowledge'});assert.equal(r.answer,entry.answer);assert.equal(r.source,'knowledge_exact');assert.equal(x.reads(),1);assert.equal(r.qa_index_accesses,1);assert.ok(r.processing_ms>=0)})
test('batch pins one index and recognizes expected unknown',async()=>{const x=setup();const r=await x.service.batch({mode:'full_knowledge',cases:[good,unknown]});assert.equal(x.reads(),1);assert.equal(r.summary.correct,2);assert.equal(r.summary.accuracy_percent,100)})
test('unexpected unknown is counted separately',async()=>{const x=setup();const r=await x.service.batch({mode:'local_only',cases:[good,unknown]});assert.equal(r.summary.unknown,1);assert.equal(r.summary.correct,1);assert.equal(r.summary.critical_failures,1)})
test('database failure is a test error not an incorrect answer',async()=>{const x=setup({read:()=>{throw Error('offline')}});const r=await x.service.batch({mode:'full_knowledge',cases:[good,unknown]});assert.equal(r.summary.error,2);assert.equal(r.summary.correct,0);assert.equal(x.reads(),1)})
test('regression compares snapshots without loading cache',async()=>{const x=setup();const r=await x.service.regression({cases:[good,unknown],baseline,candidate:{version:2,entries:[{...entry,answer:'Wrong answer.'}]}});assert.equal(r.gate.passed,false);assert.deepEqual(r.gate.regressions,['known']);assert.equal(r.published,false);assert.equal(x.reads(),0)})
test('unchanged answers pass regression',async()=>{const x=setup();const r=await x.service.regression({cases:[good,unknown],baseline,candidate:{...baseline,version:2}});assert.equal(r.gate.passed,true)})
test('critical error blocks candidate even if baseline also fails',async()=>{const x=setup();const r=await x.service.regression({cases:[{...good,accepted_answers:['Different expected answer']}],baseline,candidate:{...baseline,version:2}});assert.equal(r.gate.passed,false)})
test('invalid dataset rejects duplicate IDs and over limit',()=>{assert.throws(()=>normalizeShadowQaEvaluation([good,good]));assert.throws(()=>normalizeShadowQaEvaluation(Array.from({length:51},(_,i)=>({...good,id:String(i)}))))})
test('concurrent playground work is rejected and lock released',async()=>{let release;const x=setup({localAnswer:()=>new Promise(resolve=>release=()=>resolve({kind:'unknown',allow_knowledge:true}))});const first=x.service.test({...input,mode:'local_only'});await assert.rejects(x.service.test({...input,mode:'local_only'}),{code:'SHADOW_AI_QA_BUSY'});release();await first;const second=x.service.test({...input,mode:'local_only'});release();await second})
