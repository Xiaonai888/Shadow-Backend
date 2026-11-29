import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowAcademyKnowledgeAnswer } from './shadowAcademyKnowledgeAnswer.service.js'
import { createAcademyResourceGate } from './shadowAcademyResourceGate.js'
import { createAcademySharedGeminiTransport } from './shadowAcademySharedGeminiTransport.service.js'
import { buildAcademyGeminiBatch,ACADEMY_GEMINI_LIMITS } from './shadowAcademyGeminiBatchPrompt.js'
import { generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { createShadowAcademyRuntime } from './shadowAcademyRuntime.service.js'

const id='12345678-1234-1234-1234-123456789abc'
const hit={source_id:id,version:2,title:'Help',kind:'qa',exact_question:true,question:'How to read?',body:'First part',chunk_no:1,score:1}
const source={id,kind:'qa',version:2,current_version:2,deleted:false,language:'en',question:hit.question,chunks:['First part','Second part']}
const env={SHADOW_ACADEMY_BATCH_LEARNING_ENABLED:'true',SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED:'true',SHADOW_GEMINI_ENABLED:'true',SHADOW_GEMINI_FREE_PROJECT_CONFIRMED:'true',GEMINI_API_KEY:'synthetic_test_key_123456',SHADOW_GEMINI_DAILY_LIMIT:'120'}
const input=()=>({body:buildAcademyGeminiBatch({questions:[generateAcademyQuestion('communication.natural_reply')]}).body,maxResponseBytes:ACADEMY_GEMINI_LIMITS.maxResponseBytes})
const response=(data,status=200)=>new Response(JSON.stringify(data),{status})
const dbWith=fn=>({rpc:(name,args)=>({abortSignal:async()=>fn(name,args)})})

test('exact Q&A returns entire current source and provenance, not a truncated chunk',async()=>{
 const svc=createShadowAcademyKnowledgeAnswer({retrieval:{search:async()=>[hit]},knowledgeStore:{read:async()=>source}})
 assert.deepEqual(await svc.preview({message:'HOW to read?',language:'en'}),{status:'exact_answer',answer:'First part\n\nSecond part',sources:[{id,version:2,title:'Help'}]})
})
test('stale source and conflicting exact answers fail closed',async()=>{
 const stale=createShadowAcademyKnowledgeAnswer({retrieval:{search:async()=>[hit]},knowledgeStore:{read:async()=>({...source,current_version:3})}})
 assert.equal((await stale.preview({message:hit.question,language:'en'})).answer,null)
 const conflict=createShadowAcademyKnowledgeAnswer({retrieval:{search:async()=>[hit,{...hit,source_id:'other'}]},knowledgeStore:{read:async()=>assert.fail()}})
 assert.equal((await conflict.preview({message:hit.question,language:'en'})).status,'conflicting_answers')
})
test('related documents are excerpts only and not claimed as answers',async()=>{
 const svc=createShadowAcademyKnowledgeAnswer({retrieval:{search:async()=>[{...hit,kind:'document',exact_question:false}]},knowledgeStore:{read:async()=>assert.fail()}})
 const result=await svc.preview({message:'How to read?',language:'en'})
 assert.equal(result.answer,null);assert.equal(result.sources[0].excerpt,'First part')
})
test('resource limit rejects excess work and releases after errors',async()=>{
 const gate=createAcademyResourceGate({maxConcurrent:1})
 let release
 const first=gate.run(()=>new Promise(r=>{release=r}))
 await assert.rejects(gate.run(()=>assert.fail()),{code:'SHADOW_AI_ACADEMY_BUSY'})
 release();await first
 await assert.rejects(gate.run(()=>{throw new Error('test')}))
 assert.equal(gate.status().active,0)
})
test('teacher reserves the existing shared quota and makes one bounded request',async()=>{
 let quota=0,requests=0
 const generate=createAcademySharedGeminiTransport({env,db:dbWith((name,args)=>{quota++;assert.equal(name,'shadow_ai_gemini_reserve_v1');assert.deepEqual(args,{p_daily_limit:120});return {data:true}}),fetchImpl:async(url,opts)=>{requests++;assert.match(url,/^https:\/\/generativelanguage\.googleapis\.com\//);assert.equal(opts.redirect,'error');assert.ok(opts.signal);return response({candidates:[]})}})
 assert.deepEqual(await generate(input()),{candidates:[]});assert.equal(quota,1);assert.equal(requests,1)
})
test('teacher rejects modified prompts before quota or network',async()=>{
 const generate=createAcademySharedGeminiTransport({env,db:dbWith(()=>assert.fail()),fetchImpl:async()=>assert.fail()})
 const bad=input();bad.body.contents[0].parts[0].text='private data'
 await assert.rejects(generate(bad),{code:'SHADOW_AI_ACADEMY_TEACHER_INPUT_INVALID'})
})
test('quota denial prevents any network request',async()=>{
 const generate=createAcademySharedGeminiTransport({env,db:dbWith(()=>({data:false})),fetchImpl:async()=>assert.fail()})
 await assert.rejects(generate(input()),{code:'SHADOW_AI_ACADEMY_TEACHER_QUOTA'})
})
test('provider error does not retry and oversized response fails',async()=>{
 let calls=0
 const generate=createAcademySharedGeminiTransport({env,db:dbWith(()=>({data:true})),fetchImpl:async()=>{calls++;return calls===1?response({},429):response({text:'x'.repeat(196609)})}})
 await assert.rejects(generate(input()),{code:'SHADOW_AI_ACADEMY_TEACHER_PROVIDER_LIMIT'});assert.equal(calls,1)
 await assert.rejects(generate(input()),{code:'SHADOW_AI_ACADEMY_TEACHER_RESPONSE_INVALID'});assert.equal(calls,2)
})
test('reader runtime does not retrieve admin knowledge, does not call Gemini, and defers preorder',async()=>{
 let calls=0
 const runtime=createShadowAcademyRuntime({env,db:dbWith(()=>{calls++;return {data:[]}}),listVisibleStories:async()=>[],readVisibleStory:async()=>null,fetchImpl:async()=>assert.fail()})
 const pre=await runtime.respond({message:'How to pre-order?',language:'en'});assert.equal(pre.requires_existing_handler,true);assert.equal(pre.text,null)
 const unknown=await runtime.respond({message:'What is the diamond policy?',language:'en'});assert.equal(unknown.external_requests,0);assert.equal(calls,0)
 const greeting=await runtime.respond({message:'Hello',language:'en'});assert.equal(greeting.kind,'greeting');assert.equal(calls,2);assert.equal(greeting.personality_status,'unavailable')
 assert.equal(runtime.testIntelligence().passed,17)
})
test('runtime routes explicit preference and story ID to trusted story providers',async()=>{
 let seen=0
 const runtime=createShadowAcademyRuntime({env,db:dbWith(()=>assert.fail()),listVisibleStories:async({preferences,limit})=>{seen++;assert.equal(preferences.language,'Khmer');assert.equal(preferences.short,true);assert.equal(limit,50);return []},readVisibleStory:async({storyId})=>{seen++;assert.equal(storyId,id);return null},fetchImpl:async()=>assert.fail()})
 const r=await runtime.respond({message:'Recommend a short story',language:'en',storyLanguage:'Khmer'});assert.equal(r.story_status,'no_verified_matches');assert.deepEqual(r.stories,[])
 const s=await runtime.respond({message:'Summarize this story',language:'en',storyId:id});assert.equal(s.story_status,'not_available');assert.equal(seen,2)
})


test('saved personality applies immediately without changing payment or preorder replies',async()=>{
 const calls=[]
 let settings={tone:'friendly',length:'auto',emoji:false,humor:false,follow_up:true},revision=1
 const runtime=createShadowAcademyRuntime({env,db:dbWith((name,args)=>{
  calls.push(name)
  if(name==='shadow_ai_academy_reader_profiles_v1')return {data:[]}
  if(name==='shadow_ai_academy_personality_read_v1')return {data:{revision,settings}}
  if(name==='shadow_ai_academy_personality_write_v1'){assert.equal(args.p_expected_revision,revision);settings=args.p_settings;revision++;return {data:{ok:true,revision,settings}}}
  return assert.fail(name)
 }),listVisibleStories:async()=>[],readVisibleStory:async()=>null,fetchImpl:async()=>assert.fail()})
 const base=await runtime.respond({message:'Hello',language:'en'});assert.equal(base.personality_applied,undefined)
 await runtime.adaptive.savePersonality('owner',{expectedRevision:1,settings:{...settings,tone:'professional',length:'concise'}})
 const result=await runtime.respond({message:'Hello',language:'en'});assert.equal(result.text,'Hello.');assert.equal(result.personality_applied,true)
 const before=calls.length
 assert.equal((await runtime.respond({message:'I paid but it is not working',language:'en'})).kind,'payment_support')
 assert.equal((await runtime.respond({message:'Pre-order a book',language:'en'})).requires_existing_handler,true)
 assert.equal(calls.length,before)
})
test('daily runtime uses fresh assessment evidence and does not call teacher for an empty claim',async()=>{
 const now=Date.parse('2026-11-29T02:00:00+07:00'),calls=[]
 const runtime=createShadowAcademyRuntime({env,now:()=>now,db:dbWith((name,args)=>{
  calls.push(name)
  if(name==='shadow_ai_academy_learning_state_v1')return {data:{records:[],queue_size:0}}
  if(name==='shadow_ai_academy_assessments_read_v1')return {data:[{skill:'author',revision:1,score:0,assessed_at:new Date(now).toISOString()}]}
  if(name==='shadow_ai_academy_enqueue_v1'){assert.equal(args.p_questions[0].objective_id,'author.creative_brainstorm');return {data:args.p_questions.length}}
  if(name==='shadow_ai_academy_claim_batch_v1')return {data:{status:'nothing_to_learn',questions:[]}}
  return assert.fail(name)
 }),listVisibleStories:async()=>[],readVisibleStory:async()=>null,fetchImpl:async()=>assert.fail()})
 const result=await runtime.runDailyLearning();assert.equal(result.status,'nothing_to_learn');assert.equal(result.teacher_calls,0)
 assert.equal(calls.filter(x=>x==='shadow_ai_academy_assessments_read_v1').length,1)
})
test('unavailable assessment evidence prevents an unverified daily learning run',async()=>{
 const calls=[]
 const runtime=createShadowAcademyRuntime({env,now:()=>Date.parse('2026-11-29T02:00:00+07:00'),db:dbWith(name=>{
  calls.push(name)
  if(name==='shadow_ai_academy_learning_state_v1')return {data:{records:[],queue_size:0}}
  return {error:{code:'57014'}}
 }),listVisibleStories:async()=>[],readVisibleStory:async()=>null,fetchImpl:async()=>assert.fail()})
 assert.equal((await runtime.runDailyLearning()).status,'learning_unavailable')
 assert.deepEqual(calls,['shadow_ai_academy_learning_state_v1','shadow_ai_academy_assessments_read_v1'])
})
