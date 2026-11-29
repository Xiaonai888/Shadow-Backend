import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeShadowQaEntry, normalizeShadowQaSnapshot, shadowQaQuestionKey, SHADOW_QA_LIMITS } from '../services/shadowAi/knowledge/shadowQaKnowledge.js'
import { createShadowQaIndex } from '../services/shadowAi/knowledge/shadowQaIndex.js'
import { createShadowQaCache } from '../services/shadowAi/knowledge/shadowQaCache.service.js'

const id=n=>`10000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const row=(n=1,over={})=>({id:id(n),scope:'preorder',language:'km',question:'តើខ្ញុំអាចកក់សៀវភៅបានទេ?',variants:['ចង់កក់សៀវភៅ'],answer_kind:'informational',answer:'សូមមើលការណែនាំរបស់អ្នកនិពន្ធ។',live_topic:null,...over})
const snap=(entries=[row()],version=1)=>({entries,version})
const lookup=(index,question,scope='preorder',language='km')=>index.lookup({question,scope,language})
test('normalizes spaces, punctuation, digits and case without removing Khmer letters',()=>{
  assert.equal(shadowQaQuestionKey('  BOOK ២？ '),'book 2');assert.equal(shadowQaQuestionKey('ចង់កក់សៀវភៅ?'),'ចង់កក់សៀវភៅ')
})
test('exact known question or approved variant matches; unknown stays unknown',()=>{
  const index=createShadowQaIndex(snap());assert.equal(lookup(index,'ចង់កក់សៀវភៅ?').id,id(1));assert.equal(lookup(index,'សៀវភៅ'),null);assert.equal(lookup(index,'ចង់កក់សៀវភៅ','discover'),null);assert.equal(lookup(index,'ចង់កក់សៀវភៅ','preorder','en'),null)
})
test('normalizes duplicate variants and keeps approved question',()=>{
  const r=normalizeShadowQaEntry(row(1,{variants:['ចង់កក់សៀវភៅ?','ចង់កក់សៀវភៅ','តើខ្ញុំអាចកក់សៀវភៅបានទេ?']}));assert.deepEqual(r.variants,['ចង់កក់សៀវភៅ?'])
})
test('live question stores only approved topic, not fixed answer',()=>{
  const r=normalizeShadowQaEntry(row(1,{answer_kind:'live',answer:null,live_topic:'price'}));assert.equal(r.answer,null);assert.equal(r.live_topic,'price');assert.throws(()=>normalizeShadowQaEntry(row(1,{answer_kind:'live',live_topic:'price'})));assert.throws(()=>normalizeShadowQaEntry(row(1,{scope:'discover',answer_kind:'live',answer:null,live_topic:'price'})))
})
test('reject invalid fields, lengths, scope and controls',()=>{
  for(const over of [{id:'x'},{scope:'all'},{language:'fr'},{question:'?'},{answer:' '},{answer:'x'.repeat(2001)},{question:'a\u0000b'},{variants:Array(6).fill('hello')},{extra:true}])assert.throws(()=>normalizeShadowQaEntry(row(1,over)))
})
test('published snapshot refuses duplicate ids and question collisions',()=>{
  assert.throws(()=>normalizeShadowQaSnapshot([row(),row(2)]),{code:'SHADOW_AI_QA_CONFLICT'});assert.throws(()=>normalizeShadowQaSnapshot([row(),row(1,{scope:'reader'})]),{code:'SHADOW_AI_QA_CONFLICT'});assert.equal(normalizeShadowQaSnapshot([row(),row(2,{language:'en'})]).length,2)
})
test('entry and byte limits are bounded',()=>{
  assert.throws(()=>normalizeShadowQaSnapshot(Array(SHADOW_QA_LIMITS.entries+1).fill(row())));const large=Array.from({length:200},(_,i)=>row(i+1,{question:`Question ${i}`,variants:[],answer:'ក'.repeat(1000)}));assert.throws(()=>normalizeShadowQaSnapshot(large))
})
test('review distinguishes new, duplicate, merge and conflict without publishing',()=>{
  const index=createShadowQaIndex(snap());assert.equal(index.inspect(row(2,{question:'ថ្មី',variants:[]})).action,'new');assert.equal(index.inspect(row(2)).action,'duplicate');assert.equal(index.inspect(row(2,{variants:['សំណួរថ្មី']})).action,'merge_review');assert.equal(index.inspect(row(2,{answer:'ចម្លើយថ្មី'})).action,'conflict');assert.equal(index.count,1);assert.equal(lookup(index,'សំណួរថ្មី'),null)
})
test('multiple matching records always require conflict review',()=>{
  const index=createShadowQaIndex(snap([row(),row(2,{question:'សំណួរទីពីរ',variants:[]})]));assert.equal(index.inspect(row(3,{variants:['សំណួរទីពីរ']})).action,'conflict')
})
test('published data is immutable',()=>{const index=createShadowQaIndex(snap());const r=lookup(index,row().question);assert.throws(()=>{r.answer='bad'});assert.throws(()=>r.variants.push('bad'))})
test('cold reads coalesce and warm cache adds no database calls',async()=>{
  let reads=0,clock=1000;const cache=createShadowQaCache({now:()=>clock,readSnapshot:async()=>{reads++;return snap()}});const [a,b]=await Promise.all([cache.getIndex(),cache.getIndex()]);assert.equal(a,b);assert.equal(await cache.getIndex(),a);assert.equal(reads,1);clock+=30001;await cache.getIndex();assert.equal(reads,2)
})
test('publish invalidation reloads the new version',async()=>{
  let version=1;const cache=createShadowQaCache({readSnapshot:async()=>snap([],version)});assert.equal((await cache.getIndex()).version,1);version=2;cache.invalidate();assert.equal((await cache.getIndex()).version,2)
})
test('invalidation during an in-flight read prevents stale return',async()=>{
  let resolve;let first=true;const cache=createShadowQaCache({readSnapshot:()=>{if(first){first=false;return new Promise(r=>{resolve=r})}return snap([],2)}});const pending=cache.getIndex();await Promise.resolve();cache.invalidate();assert.equal((await cache.getIndex()).version,2);resolve(snap([],1));await assert.rejects(pending,{code:'SHADOW_AI_QA_UNAVAILABLE'});assert.equal((await cache.getIndex()).version,2)
})
test('expired data is never served after a read error and retries are bounded',async()=>{
  let clock=1000,reads=0,fail=false;const cache=createShadowQaCache({now:()=>clock,readSnapshot:async()=>{reads++;if(fail)throw Error('private');return snap()}});await cache.getIndex();clock+=30001;fail=true;await assert.rejects(cache.getIndex(),{code:'SHADOW_AI_QA_UNAVAILABLE'});await assert.rejects(cache.getIndex(),{code:'SHADOW_AI_QA_UNAVAILABLE'});assert.equal(reads,2);clock+=15001;fail=false;await cache.getIndex();assert.equal(reads,3)
})
