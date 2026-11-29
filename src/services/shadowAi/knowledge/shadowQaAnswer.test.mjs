import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveShadowQaAnswer } from './shadowQaAnswer.js'
import { createShadowQaIndex } from './shadowQaIndex.js'

const id='11111111-1111-4111-8111-111111111111'
const input={scope:'preorder',language:'km',question:'កក់សៀវភៅ?'}
const entry={id,scope:input.scope,language:input.language,question:input.question,variants:['ចង់កក់សៀវភៅ'],answer_kind:'informational',answer:'ចូល Author Page',live_topic:null}
const unknown=()=>({kind:'unknown',allow_knowledge:true})
const index=createShadowQaIndex({version:2,entries:[entry]})
test('local only never calls Q&A cache',async()=>{const r=await resolveShadowQaAnswer({input,localAnswer:unknown});assert.equal(r.kind,'unknown');assert.equal(r.knowledge_version,null)})
test('exact approved answer includes version and ID',async()=>{const r=await resolveShadowQaAnswer({input:{...input,question:'ចង់កក់សៀវភៅ'},localAnswer:unknown,getIndex:()=>index});assert.equal(r.answer,entry.answer);assert.equal(r.knowledge_id,id);assert.equal(r.knowledge_version,2)})
test('different scope or language does not leak knowledge',async()=>{for(const query of [{...input,scope:'general'},{...input,language:'en'}])assert.equal((await resolveShadowQaAnswer({input:query,localAnswer:unknown,getIndex:()=>index})).kind,'unknown')})
test('similar but unapproved question is not answered',async()=>assert.equal((await resolveShadowQaAnswer({input:{...input,question:'កក់សៀវភៅថ្មី?'},localAnswer:unknown,getIndex:()=>index})).kind,'unknown'))
test('local live and blocked decisions override stored text',async()=>{for(const local of [{kind:'live',live_topic:'price',allow_knowledge:false},{kind:'blocked',allow_knowledge:false},{kind:'unknown',allow_knowledge:false}]){const result=await resolveShadowQaAnswer({input,localAnswer:()=>local,getIndex:()=>assert.fail('must not load cache')});assert.equal(result.kind,local.kind)}})
test('live knowledge returns route rather than invented facts',async()=>{const live=createShadowQaIndex({version:3,entries:[{...entry,answer_kind:'live',answer:null,live_topic:'stock'}]});const r=await resolveShadowQaAnswer({input,localAnswer:unknown,getIndex:()=>live});assert.equal(r.live_topic,'stock');assert.equal(r.answer,null);assert.equal(r.source,'knowledge_live_route')})
test('invalid local permissions fail closed',async()=>assert.rejects(resolveShadowQaAnswer({input,localAnswer:()=>({kind:'blocked',allow_knowledge:true}),getIndex:()=>index}),{code:'SHADOW_AI_QA_UNAVAILABLE'}))
test('cache failure is not silently called unknown',async()=>assert.rejects(resolveShadowQaAnswer({input,localAnswer:unknown,getIndex:()=>{throw Error('unavailable')}}),/unavailable/))
