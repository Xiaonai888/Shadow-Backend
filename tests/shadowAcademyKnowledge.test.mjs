import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeAcademyKnowledge,splitAcademyKnowledgeText } from '../src/services/shadowAi/academy/shadowAcademyKnowledgeInput.js'
import { createShadowAcademyKnowledgeStore } from '../src/services/shadowAi/academy/shadowAcademyKnowledgeStore.service.js'

const id='d86e6b2a-12bc-4f30-a789-013456789abc'
const qa={kind:'qa',title:'Reader guide',category:'support',language:'km',question:'តើអានរឿងដោយរបៀបណា?',answer:'អានតាមភាគដែលមានសិទ្ធិ។'}
function mock(data,error=null){const calls=[];return {calls,db:{rpc(name,args){calls.push({name,args});return {abortSignal(signal){assert.ok(signal instanceof AbortSignal);return Promise.resolve({data,error})}}}}}}

test('Q&A keeps official question and answer as knowledge',()=>{const v=normalizeAcademyKnowledge(qa);assert.equal(v.question,qa.question);assert.deepEqual(v.chunks,[qa.answer])})
test('Unicode text splits without breaking surrogate pairs',()=>{const value='😀'.repeat(1700);const chunks=splitAcademyKnowledgeText(value);assert.equal(chunks.length,2);assert.equal([...chunks[0]].length,1600);assert.equal(chunks.join(''),value)})
test('paragraphs preserved and blank text rejected',()=>{assert.deepEqual(splitAcademyKnowledgeText(' A\r\n\r\nB '),['A\n\nB']);assert.throws(()=>splitAcademyKnowledgeText('  '),{code:'SHADOW_AI_ACADEMY_INVALID'})})
test('input limits and unsupported categories are enforced',()=>{assert.throws(()=>normalizeAcademyKnowledge({...qa,category:'preorder'}));assert.throws(()=>normalizeAcademyKnowledge({...qa,answer:'a'.repeat(8001)}));assert.throws(()=>normalizeAcademyKnowledge({...qa,extra:true}));assert.throws(()=>splitAcademyKnowledgeText('a'.repeat(102401)))})
test('create, replace and delete each use one versioned RPC',async()=>{for(const [method,version,deleted] of [['create',1,false],['replace',2,false],['remove',2,true]]){const m=mock({ok:true,id,version,deleted});const store=createShadowAcademyKnowledgeStore(m);const args=method==='create'?['admin',qa]:method==='replace'?['admin',id,1,qa]:['admin',id,1];assert.deepEqual(await store[method](...args),{id,version,deleted});assert.equal(m.calls.length,1);assert.equal(m.calls[0].args.p_expected_version,version-1);assert.equal(m.calls[0].args.p_delete,deleted)}})
test('conflict and deleted current source fail closed',async()=>{const store=createShadowAcademyKnowledgeStore(mock({ok:false,code:'SHADOW_AI_ACADEMY_CONFLICT'}));await assert.rejects(store.replace('admin',id,1,qa),{statusCode:409});const removed=createShadowAcademyKnowledgeStore(mock({id,version:2,deleted:true,chunks:[]}));await assert.rejects(removed.read(id),{statusCode:404})})
test('invalid requests do not touch DB',async()=>{const m=mock(null);const store=createShadowAcademyKnowledgeStore(m);await assert.rejects(store.list({limit:31}),{statusCode:400});await assert.rejects(store.replace('admin','bad',1,qa),{statusCode:400});assert.equal(m.calls.length,0)})
test('bounded metadata listing and database failure',async()=>{const m=mock({sources:[],has_more:false,next_after:null});const store=createShadowAcademyKnowledgeStore(m);assert.deepEqual(await store.list(),{sources:[],has_more:false,next_after:null});assert.equal(m.calls[0].args.p_limit,20);await assert.rejects(createShadowAcademyKnowledgeStore(mock(null,{code:'XX000'})).read(id),{statusCode:503})})
