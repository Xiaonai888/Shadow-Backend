import test from 'node:test'
import assert from 'node:assert/strict'
import { generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { planAcademyLearning } from './shadowAcademyLearningDirector.js'
import { normalizeAcademyLesson,normalizeAcademyLessonBatch } from './shadowAcademyLessonMemory.js'
import { createShadowAcademyLearningQueue } from './shadowAcademyLearningQueue.service.js'
import { academyLearningWindow,createShadowAcademyDailyBatch } from './shadowAcademyDailyBatch.service.js'

const day='2026-11-29',time=Date.parse(`${day}T02:00:00+07:00`)
const env={SHADOW_ACADEMY_BATCH_LEARNING_ENABLED:'true',SHADOW_GEMINI_ENABLED:'true',SHADOW_GEMINI_FREE_PROJECT_CONFIRMED:'true',SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED:'true'}
const q=generateAcademyQuestion('communication.natural_reply')
const q2=generateAcademyQuestion('safety.grounded_facts')
const lesson=id=>({objective_id:id,intent:'Understand the request',decision_rules:['Use verified facts'],response_patterns:['Hello, how can I help?'],common_mistakes:['Guessing'],restrictions:['No private data'],practice:{question:'Hi there',expected_behaviors:['Respond naturally']}})
function mockDb(replies){const calls=[];return {calls,rpc(name,args){calls.push({name,args});return {async abortSignal(signal){assert.ok(signal instanceof AbortSignal);return {data:replies[name],error:null}}}}}}
function mockQueue(questions=[q,q2]){const calls=[];return {calls,async state(){return {records:[],queueSize:0}},async enqueue(rows){calls.push(['enqueue',rows]);return rows.length},async claim(d,limit,options){calls.push(['claim',d,limit,options]);return {status:questions.length?'claimed':'nothing_to_learn',questions}},async finish(d,ids,lessons){calls.push(['finish',d,ids,lessons]);return {status:lessons.length===ids.length?'completed':lessons.length?'partial':'failed',saved:lessons.length}}}}
const runtime=(queue,teachBatch,extra={})=>createShadowAcademyDailyBatch({queue,teachBatch,env,now:()=>time,...extra})

test('lesson schema permits structured non-executable data and rejects unknown keys, duplicate and unknown objectives',()=>{
 assert.deepEqual(normalizeAcademyLesson(lesson(q.id)),lesson(q.id))
 assert.throws(()=>normalizeAcademyLesson({...lesson(q.id),code:'run()'}))
 assert.throws(()=>normalizeAcademyLesson({...lesson(q.id),decision_rules:['same','same']}))
 assert.throws(()=>normalizeAcademyLesson(lesson('preorder.price')))
 assert.throws(()=>normalizeAcademyLessonBatch([lesson(q.id),lesson(q.id)],[q.id]))
 assert.throws(()=>normalizeAcademyLessonBatch([lesson(q2.id)],[q.id]))
})
test('queue state validates counts and persistent canonical hashes',async()=>{
 const row={objective_id:q.id,question_key:q.question_key,status:'queued'}
 const db=mockDb({shadow_ai_academy_learning_state_v1:{records:[row],queue_size:1}})
 assert.deepEqual(await createShadowAcademyLearningQueue({db}).state(),{records:[row],queueSize:1})
 const bad=mockDb({shadow_ai_academy_learning_state_v1:{records:[row],queue_size:0}})
 await assert.rejects(()=>createShadowAcademyLearningQueue({db:bad}).state(),{statusCode:503})
})
test('enqueue sends only canonical IDs and metadata in a bounded RPC',async()=>{
 const db=mockDb({shadow_ai_academy_enqueue_v1:1}),queue=createShadowAcademyLearningQueue({db})
 const row=planAcademyLearning({limit:1}).questions[0]
 assert.equal(await queue.enqueue([row]),1)
 assert.deepEqual(Object.keys(db.calls[0].args.p_questions[0]).sort(),['curriculum_version','objective_id','priority','question_key'])
 await assert.rejects(()=>queue.enqueue([{...row,question:'modified'}]),{statusCode:400})
 await assert.rejects(()=>queue.enqueue([row,row]),{statusCode:400})
 assert.equal(await queue.enqueue([]),0)
 assert.equal(db.calls.length,1)
})
test('claim regenerates synthetic question and rejects an excluded or mismatched response',async()=>{
 const row={objective_id:q.id,question_key:q.question_key,curriculum_version:1}
 const db=mockDb({shadow_ai_academy_claim_batch_v1:{status:'claimed',questions:[row]}}),queue=createShadowAcademyLearningQueue({db})
 assert.deepEqual(await queue.claim(day),{status:'claimed',questions:[q]})
 await assert.rejects(()=>queue.claim(day,10,{coveredIds:[q.id]}),{statusCode:503})
 await assert.rejects(()=>queue.claim(day,11),{statusCode:400})
})
test('finish saves pending lesson data in one RPC and fails closed on mismatch',async()=>{
 const db=mockDb({shadow_ai_academy_finish_batch_v1:{status:'partial',saved:1}}),queue=createShadowAcademyLearningQueue({db})
 assert.deepEqual(await queue.finish(day,[q.id,q2.id],[lesson(q.id)]),{status:'partial',saved:1})
 assert.equal(db.calls[0].args.p_lessons.length,1)
 await assert.rejects(()=>queue.finish(day,[q.id],[lesson(q2.id)]),{statusCode:400})
})
test('Cambodia time window matches 02:00 only',()=>{
 assert.deepEqual(academyLearningWindow(time),{day,due:true})
 assert.equal(academyLearningWindow(time-1).due,false)
 assert.equal(academyLearningWindow(time+3600000).due,false)
})
test('daily batch calls teacher once and saves only pending lessons',async()=>{
 const queue=mockQueue();let calls=0
 const run=runtime(queue,async({questions})=>{calls++;assert.deepEqual(questions,[q,q2]);return questions.map(x=>lesson(x.id))})
 const result=await run()
 assert.equal(calls,1);assert.equal(result.status,'completed');assert.equal(result.lessons_pending,2);assert.equal(result.knowledge_published,false);assert.equal(result.reader_fallback_enabled,false)
 assert.equal(queue.calls.filter(x=>x[0]==='finish').length,1)
})
test('disabled, outside-window, empty or claimed day never call teacher',async()=>{
 let calls=0;const teacher=async()=>{calls++;return []}
 assert.equal((await runtime(mockQueue(),teacher,{env:{}})()).status,'disabled')
 assert.equal((await runtime(mockQueue(),teacher,{now:()=>time-1})()).status,'outside_window')
 assert.equal((await runtime(mockQueue([]),teacher)()).status,'nothing_to_learn')
 const queue=mockQueue();queue.claim=async()=>({status:'already_claimed',questions:[]})
 assert.equal((await runtime(queue,teacher)()).status,'already_claimed')
 assert.equal(calls,0)
})
test('failed teacher is finished with no lessons and no same-run retries',async()=>{
 const queue=mockQueue();let calls=0
 const result=await runtime(queue,async()=>{calls++;throw new Error('quota')})()
 assert.equal(calls,1);assert.equal(result.status,'failed');assert.deepEqual(queue.calls.at(-1),['finish',day,[q.id,q2.id],[]])
})
test('invalid, duplicate or unclaimed teacher rows cannot enter pending review',async()=>{
 const queue=mockQueue()
 const result=await runtime(queue,async()=>[lesson(q.id),lesson(q.id),lesson(q2.id),lesson('preorder.price')])()
 assert.equal(result.status,'partial');assert.deepEqual(queue.calls.at(-1)[3],[lesson(q2.id)])
})
test('known answers and verified coverage are passed to claim exclusion',async()=>{
 const queue=mockQueue([])
 await runtime(queue,async()=>[],{readEvidence:async()=>({answeredObjectiveIds:[q.id],answeredQuestions:[q2.question]})})()
 assert.deepEqual(queue.calls.find(x=>x[0]==='claim')[3],{coveredIds:[q.id],excludedIds:[q2.id]})
})
test('concurrent in-process run is blocked while teacher is active',async()=>{
 let release,entered;const wait=new Promise(r=>{release=r}),ready=new Promise(r=>{entered=r})
 const run=runtime(mockQueue(),async()=>{entered();await wait;return []})
 const first=run();await ready;assert.equal((await run()).status,'busy');release();await first
})
