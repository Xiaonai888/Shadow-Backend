import test from 'node:test'
import assert from 'node:assert/strict'
import { createShadowAcademyScheduler } from './shadowAcademyScheduler.js'
import { createShadowAcademyAdminManagement } from './shadowAcademyAdminManagement.service.js'
import { generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'

const env={SHADOW_ACADEMY_BATCH_LEARNING_ENABLED:'true',SHADOW_GEMINI_ENABLED:'true',SHADOW_GEMINI_FREE_PROJECT_CONFIRMED:'true',SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED:'true',SHADOW_GEMINI_BATCH_LEARNING_ENABLED:'false'}
const id='12345678-1234-1234-1234-123456789abc'
const dbWith=fn=>({rpc:(name,args)=>({abortSignal:async()=>fn(name,args)})})
const record=(id,status)=>({objective_id:id,status,question_key:generateAcademyQuestion(id).question_key})
const records=[record('communication.natural_reply','queued'),record('author.creative_brainstorm','approved'),record('safety.grounded_facts','pending_review')]
const runtime={queue:{state:async()=>({records,queueSize:1})},knowledgeStore:{read:async()=>assert.fail()},resourceStatus:()=>({active:0,max_concurrent:4,queued:0})}
const management=fn=>createShadowAcademyAdminManagement({runtime,db:dbWith(fn),scheduler:{status:()=>({enabled:false})}})

test('scheduler reuses injected implementation with isolated flag, without mutating original environment',async()=>{
 let args
 const e={...env},scheduler=createShadowAcademyScheduler({env:e,runtime:{runDailyLearning:async()=>({day:'2026-11-29',status:'completed',teacher_calls:1,lessons_pending:10})},createScheduler:x=>{args=x;return {start:()=>x.env.SHADOW_GEMINI_BATCH_LEARNING_ENABLED==='true',stop:()=>true}}})
 assert.equal(scheduler.start(),true);assert.equal(e.SHADOW_GEMINI_BATCH_LEARNING_ENABLED,'false');assert.equal(scheduler.status().enabled,true)
 await args.runDailyLearning();assert.equal(scheduler.status().last_process_result.lessons_pending,10)
 e.SHADOW_ACADEMY_BATCH_LEARNING_ENABLED='false';assert.equal(scheduler.start(),false);assert.equal(scheduler.status().enabled,false);assert.equal(scheduler.stop(),true)
})
test('scheduler reports partial learning without logging content',async()=>{
 let args;const errors=[]
 createShadowAcademyScheduler({env,runtime:{runDailyLearning:async()=>({status:'partial',private:'not for logs'})},createScheduler:x=>{args=x;return {start:()=>true,stop:()=>true}},onError:e=>errors.push(e)})
 await args.runDailyLearning();assert.deepEqual(errors,[{code:'SHADOW_AI_ACADEMY_DAILY_LEARNING_FAILED'}])
})
test('overview and curriculum remain bounded and do not call external services',async()=>{
 const m=management(()=>assert.fail()),o=await m.overview();assert.equal(o.total_objectives,42);assert.equal(o.counts.approved,1);assert.equal(o.queue_size,1);assert.equal(o.reader_fallback_enabled,false);assert.equal(m.curriculum().objectives.length,42)
})
test('queue uses stable cursor and filter, returning canonical questions',async()=>{
 const m=management(()=>assert.fail()),first=await m.listQueue({limit:1});assert.equal(first.rows[0].objective_id,'author.creative_brainstorm');assert.equal(first.has_more,true)
 const second=await m.listQueue({after:first.next_after,limit:1});assert.equal(second.rows[0].objective_id,'communication.natural_reply')
 const pending=await m.listQueue({status:'pending_review'});assert.equal(pending.rows[0].question,generateAcademyQuestion('safety.grounded_facts').question);assert.equal(pending.next_after,null)
 await assert.rejects(m.listQueue({limit:31}),{statusCode:400});await assert.rejects(m.listQueue({status:'invalid'}),{statusCode:400})
})
test('history uses exact bounded RPC and validates dates',async()=>{
 const m=management((name,args)=>{assert.equal(name,'shadow_ai_academy_run_history_v1');assert.deepEqual(args,{p_before:'2026-11-29',p_limit:1});return {data:{rows:[{day:'2026-11-28',status:'partial',question_count:10,saved_count:2}],has_more:true,next_before:'2026-11-28'}}})
 assert.equal((await m.learningHistory({before:'2026-11-29',limit:1})).next_before,'2026-11-28');await assert.rejects(m.learningHistory({before:'2026-02-30'}),{statusCode:400})
})
test('source history returns metadata only and checks cursors',async()=>{
 const m=management((name,args)=>{assert.equal(name,'shadow_ai_academy_source_history_v1');assert.deepEqual(args,{p_id:id,p_before:3,p_limit:1});return {data:{rows:[{version:2,title:'Guide',deleted:false}],has_more:false,next_before:null}}})
 assert.equal((await m.sourceHistory(id,{before:3,limit:1})).rows[0].version,2);await assert.rejects(m.sourceHistory('invalid'),{statusCode:400})
})
test('rollback delegates exact archived content to atomic database function',async()=>{
 const m=management((name,args)=>{assert.equal(name,'shadow_ai_academy_source_rollback_v1');assert.deepEqual(args,{p_id:id,p_expected_version:3,p_source_version:1,p_admin_id:'owner'});return {data:{ok:true,id,version:4,deleted:false}}})
 assert.equal((await m.rollbackSource('owner',id,{expected_version:3,source_version:1})).version,4);await assert.rejects(m.rollbackSource('owner',id,{expected_version:3,source_version:3}),{statusCode:400})
})
test('conflict and malformed database response fail closed',async()=>{
 const conflict=management(()=>({data:{ok:false,code:'SHADOW_AI_ACADEMY_CONFLICT'}}));await assert.rejects(conflict.rollbackSource('owner',id,{expected_version:3,source_version:1}),{statusCode:409})
 const malformed=management(()=>({data:{rows:[],has_more:true,next_before:null}}));await assert.rejects(malformed.learningHistory(),{statusCode:503})
})
