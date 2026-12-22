import test from 'node:test'
import assert from 'node:assert/strict'
import {createKnowledgeFileRuntime} from '../src/services/shadowAi/knowledge/shadowKnowledgeFileRuntime.js'
const id='00000000-0000-0000-0000-000000000001'
function setup(){let reads=0;const files={list:async()=>({files:[{id,name:'a',signed_url:'secret'}],page:1,limit:30,has_more:false}),prepare:async()=>{},finalize:async()=>{},remove:async()=>{throw Error('failed')},download:async()=>({url:'fresh'})};const list=files.list;files.list=async()=>{reads++;return list()};return {runtime:createKnowledgeFileRuntime({files}),reads:()=>reads}}
test('cache is scoped by actor and excludes credentials',async()=>{const {runtime,reads}=setup();const a=await runtime.list('a',id);assert.equal(a.files[0].signed_url,undefined);await runtime.list('a',id);await runtime.list('b',id);assert.equal(reads(),2)})
test('writes including failed writes invalidate',async()=>{const {runtime,reads}=setup();await runtime.list('a',id);await runtime.prepare();await runtime.list('a',id);await assert.rejects(runtime.remove());await runtime.list('a',id);assert.equal(reads(),3)})
test('invalid queries cannot hit cache',async()=>{const {runtime}=setup();await runtime.list('a',id);await assert.rejects(runtime.list('a',id,{page:'01'}));await assert.rejects(runtime.list('a',id,{extra:'1'}))})
test('download bypasses cache',async()=>{const {runtime}=setup();assert.deepEqual(await runtime.download(),{url:'fresh'})})

test('shared guard returns a recognized word busy error',async()=>{const {createKnowledgeWorkGuard}=await import('../src/services/shadowAi/knowledge/shadowKnowledgeWorkGuard.js');const guard=createKnowledgeWorkGuard();let release;const pending=guard.run(()=>new Promise(r=>{release=r}));const files=Object.fromEntries(['list','prepare','finalize','remove','download'].map(k=>[k,async()=>{}]));const runtime=createKnowledgeFileRuntime({files,guard});try{await assert.rejects(runtime.finalize(),{code:'SHADOW_AI_KNOWLEDGE_WORD_BUSY',statusCode:429})}finally{release();await pending}})
