import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowAcademyReader } from './shadowAcademyReader.service.js'
import { createShadowAcademyReaderKnowledge } from './shadowAcademyReaderKnowledge.service.js'
import { createShadowAcademySkillEngine } from './shadowAcademySkillEngine.js'
const env={SHADOW_ACADEMY_READER_ENABLED:'true',SHADOW_AI_ENABLED:'true'}
const entry=(scope,answer='Read from your library.',language='en')=>({scope,language,answer,answer_kind:'informational',live_topic:null})
function fixture({rows={},enabled=true,flags=env,cacheFails=false,runtimeReply}={}){
 const calls={enabled:0,index:0,lookup:[],runtime:0}
 const qaCache={async getIndex(){calls.index++;if(cacheFails)throw Error();return {version:7,lookup(q){calls.lookup.push(q);return rows[q.scope]??null}}}}
 const local=createShadowAcademySkillEngine()
 const runtime={async respond(input){calls.runtime++;return runtimeReply??local.respond(input)}}
 const reader=createShadowAcademyReader({runtime,qaCache,env:flags,isEnabled:async()=>{calls.enabled++;return enabled}})
 return {reader,qaCache,calls}
}
const input={message:'Where is my library?',language:'en'}
test('disabled flag avoids all dependencies',async()=>{const {reader,calls}=fixture({flags:{}});await assert.rejects(reader.respond(input),{code:'SHADOW_AI_ACADEMY_READER_DISABLED'});assert.deepEqual(calls,{enabled:0,index:0,lookup:[],runtime:0})})
test('global settings disabled',async()=>{const {reader,calls}=fixture({enabled:false});await assert.rejects(reader.respond(input),{code:'SHADOW_AI_ACADEMY_READER_DISABLED'});assert.equal(calls.index,0);assert.equal(calls.runtime,0)})
test('invalid fields or language rejected before DB',async()=>{const {reader,calls}=fixture();for(const raw of [{...input,scope:'preorder'},{...input,language:'xx'},{...input,storyId:'bad'},{...input,storyLanguage:'invalid'},{...input,variant:-1}])await assert.rejects(reader.respond(raw),{statusCode:400});assert.equal(calls.enabled,0)})
test('preorder isolated',async()=>{const {reader,calls}=fixture({rows:{reader:entry('reader')}});const r=await reader.respond({message:'pre-order a book',language:'en'});assert.equal(r.requires_existing_handler,true);assert.equal(calls.index,0);assert.equal(calls.runtime,0)})
test('payment and support rules take precedence',async()=>{const {reader,calls}=fixture({rows:{reader:entry('reader')}});assert.equal((await reader.respond({message:'payment refund',language:'en'})).kind,'payment_support');assert.equal((await reader.respond({message:'login error',language:'en'})).kind,'support');assert.equal(calls.index,0)})
test('published reader answer and scoped lookup',async()=>{const {reader,calls}=fixture({rows:{reader:entry('reader')}});assert.deepEqual(await reader.respond(input),{text:'Read from your library.',kind:'knowledge',language:'en',source:'published_qa',knowledge_version:7,external_requests:0});assert.deepEqual(calls.lookup.map(q=>q.scope),['reader','general']);assert.equal(calls.runtime,0)})
test('scope conflict falls back without leaking answers',async()=>{const {reader,calls}=fixture({rows:{reader:entry('reader','first'),general:entry('general','second')}});const r=await reader.respond(input);assert.equal(r.kind,'unknown');assert.equal(calls.runtime,1);assert.ok(!r.text.includes('first')&&!r.text.includes('second'))})
test('matching answers across scopes allowed',async()=>{const {reader}=fixture({rows:{reader:entry('reader'),general:entry('general')}});assert.equal((await reader.respond(input)).kind,'knowledge')})
test('bad or live row rejected, and unrelated scope never queried',async()=>{for(const rows of [{reader:{...entry('reader'),answer_kind:'live'}},{reader:entry('preorder')},{reader:entry('reader','test','km')},{preorder:entry('preorder')}]){const {reader}=fixture({rows});assert.equal((await reader.respond(input)).kind,'unknown')}})
test('unavailable cache falls back locally',async()=>{const {reader,calls}=fixture({cacheFails:true});assert.equal((await reader.respond(input)).kind,'unknown');assert.equal(calls.runtime,1)})
test('greeting and story intent do not access cache',async()=>{const {reader,calls}=fixture();for(const message of ['hello','recommend a short story','summary'])await reader.respond({message,language:'en'});assert.equal(calls.index,0);assert.equal(calls.runtime,3)})
test('oversize Q&A query skips cache',async()=>{const {qaCache,calls}=fixture();const k=createShadowAcademyReaderKnowledge({qaCache});assert.equal(await k.answer({message:'a'.repeat(241),language:'en',intent:'unknown'}),null);assert.equal(calls.index,0)})
test('response strips internal metadata',async()=>{const {reader}=fixture({runtimeReply:{text:'Hello',kind:'greeting',language:'en',admin_id:'secret',understanding:{},skill_applied:'test'}});assert.deepEqual(await reader.respond({message:'hello',language:'en'}),{text:'Hello',kind:'greeting',language:'en',external_requests:0})})
test('concurrency bounded without queue',async()=>{let release;const pending=new Promise(resolve=>{release=resolve});const reader=createShadowAcademyReader({runtime:createShadowAcademySkillEngine(),qaCache:{getIndex:async()=>({version:1,lookup:()=>null})},env,isEnabled:async()=>{await pending;return true}});const a=reader.respond(input),b=reader.respond(input);await assert.rejects(reader.respond(input),{statusCode:429});release();await Promise.all([a,b])})
