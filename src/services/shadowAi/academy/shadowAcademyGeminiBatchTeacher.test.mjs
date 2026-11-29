import test from 'node:test'
import assert from 'node:assert/strict'
import { generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { planAcademyLearning } from './shadowAcademyLearningDirector.js'
import { buildAcademyGeminiBatch, ACADEMY_GEMINI_LIMITS } from './shadowAcademyGeminiBatchPrompt.js'
import { parseAcademyGeminiResponse } from './shadowAcademyGeminiResponse.js'
import { verifyAcademyTeacherLessons } from './shadowAcademyLessonVerification.js'
import { createShadowAcademyGeminiBatchTeacher } from './shadowAcademyGeminiBatchTeacher.service.js'
import { createShadowAcademyDailyBatch } from './shadowAcademyDailyBatch.service.js'

const env={SHADOW_ACADEMY_BATCH_LEARNING_ENABLED:'true',SHADOW_GEMINI_ENABLED:'true',SHADOW_GEMINI_FREE_PROJECT_CONFIRMED:'true',SHADOW_GEMINI_ADULT_ADMIN_TOOL_CONFIRMED:'true'}
const questions=planAcademyLearning().questions
const ids=questions.map(q=>q.objective_id)
const lesson=objective_id=>({objective_id,intent:'Understand a synthetic request',decision_rules:['Check facts before replying'],response_patterns:['Offer a concise answer','Ask for the missing preference'],common_mistakes:['Inventing a title'],restrictions:['Never expose private information'],practice:{question:'A fictional reader asks for help choosing a book. What should the assistant do?',expected_behaviors:['Use only available facts']}})
const envelope=(lessons,finishReason='STOP')=>({candidates:[{finishReason,content:{parts:[{text:JSON.stringify({lessons})}]}}]})

test('ten canonical questions form one bounded structured request',()=>{
 const {body,objectiveIds}=buildAcademyGeminiBatch({questions})
 assert.deepEqual(objectiveIds,ids);assert.equal(body.generationConfig.candidateCount,1)
 assert.equal(body.generationConfig.maxOutputTokens,8192)
 assert.ok(Buffer.byteLength(JSON.stringify(body))<=ACADEMY_GEMINI_LIMITS.maxRequestBytes)
 assert.equal(body.generationConfig.responseSchema.properties.lessons.maxItems,10)
 assert.deepEqual(body.generationConfig.responseSchema.properties.lessons.items.properties.objective_id.enum,ids)
})
test('rejects changed canonical questions and never forwards extra private fields',()=>{
 assert.throws(()=>buildAcademyGeminiBatch({questions:[{...questions[0],question:'PRIVATE READER MESSAGE'}]}))
 assert.throws(()=>buildAcademyGeminiBatch({questions:[questions[0],questions[0]]}))
 assert.throws(()=>buildAcademyGeminiBatch({questions:[]}))
 assert.throws(()=>buildAcademyGeminiBatch({questions:[...questions,generateAcademyQuestion('author.creative_brainstorm')]}))
 const result=buildAcademyGeminiBatch({questions:[{...questions[0],reader_message:'PRIVATE READER MESSAGE'}]})
 assert.ok(!JSON.stringify(result).includes('PRIVATE READER MESSAGE'))
})
test('provider response accepts structured JSON but rejects blocked, incomplete, malformed or oversized payloads',()=>{
 assert.deepEqual(parseAcademyGeminiResponse(envelope([lesson(ids[0])])),[lesson(ids[0])])
 assert.throws(()=>parseAcademyGeminiResponse(envelope([],'MAX_TOKENS')))
 assert.throws(()=>parseAcademyGeminiResponse({...envelope([]),promptFeedback:{blockReason:'SAFETY'}}))
 assert.throws(()=>parseAcademyGeminiResponse({candidates:[{finishReason:'STOP',content:{parts:[{text:'not json'}]}}]}))
 assert.throws(()=>parseAcademyGeminiResponse({...envelope([]),extra:'x'.repeat(ACADEMY_GEMINI_LIMITS.maxResponseBytes)}))
})
test('thought content is not parsed as a lesson and tool calls are rejected',()=>{
 const response=envelope([lesson(ids[0])]);response.candidates[0].content.parts.unshift({thought:true,text:'private reasoning'})
 assert.deepEqual(parseAcademyGeminiResponse(response),[lesson(ids[0])])
 response.candidates[0].content.parts.push({functionCall:{name:'write'}})
 assert.throws(()=>parseAcademyGeminiResponse(response))
})
test('structural verification keeps valid siblings, rejects duplicates and flags missing lessons',()=>{
 const result=verifyAcademyTeacherLessons([lesson(ids[0]),lesson(ids[1]),lesson(ids[1]),{...lesson(ids[2]),intent:''},lesson('unknown')],ids.slice(0,4))
 assert.deepEqual(result.lessons,[lesson(ids[0])]);assert.deepEqual(result.rejected.map(x=>x.reason),['duplicate_objective','invalid_lesson','missing_lesson'])
 assert.equal(result.verification,'structural_only');assert.equal(result.requires_admin_approval,true);assert.equal(result.knowledge_published,false)
})
test('rejects one-pattern lessons and cosmetic repetition',()=>{
 const result=verifyAcademyTeacherLessons([{...lesson(ids[0]),response_patterns:['Hello',' hello! ']}],[ids[0]])
 assert.equal(result.lessons.length,0);assert.equal(result.rejected[0].reason,'insufficient_response_variation')
 assert.equal(verifyAcademyTeacherLessons([{...lesson(ids[0]),response_patterns:['Hello']}],[ids[0]]).lessons.length,0)
})
test('teacher calls injected shared transport once and only returns pending lesson candidates',async()=>{
 let calls=0
 const teach=createShadowAcademyGeminiBatchTeacher({env,generateStructured:async request=>{calls++;assert.equal(request.maxResponseBytes,ACADEMY_GEMINI_LIMITS.maxResponseBytes);assert.equal(request.body.generationConfig.candidateCount,1);return envelope(ids.map(lesson))}})
 assert.equal((await teach({questions})).length,10);assert.equal(calls,1)
})
test('disabled teacher and invalid input make no provider calls',async()=>{
 let calls=0;const generateStructured=async()=>{calls++;return envelope([])}
 await assert.rejects(createShadowAcademyGeminiBatchTeacher({env:{},generateStructured})({questions}))
 await assert.rejects(createShadowAcademyGeminiBatchTeacher({env,generateStructured})({questions:[]}))
 assert.equal(calls,0)
})
test('concurrent work is rejected and a failed transport is never retried internally',async()=>{
 let calls=0,release
 const pending=new Promise(resolve=>{release=resolve})
 const teach=createShadowAcademyGeminiBatchTeacher({env,generateStructured:async()=>{calls++;await pending;throw new Error('provider failure')}})
 const first=teach({questions});await assert.rejects(teach({questions}),{code:'SHADOW_AI_ACADEMY_TEACHER_BUSY'});release();await assert.rejects(first);assert.equal(calls,1)
})
test('daily batch retains partial verified lessons and makes one teacher call',async()=>{
 let calls=0,finished
 const teachBatch=createShadowAcademyGeminiBatchTeacher({env,generateStructured:async()=>{calls++;return envelope([lesson(ids[0])])}})
 const queue={state:async()=>({records:[],queueSize:0}),enqueue:async()=>10,claim:async()=>({status:'claimed',questions}),finish:async(day,requested,saved)=>{finished={day,requested,saved};return {status:'partial',saved:saved.length}}}
 const run=createShadowAcademyDailyBatch({queue,teachBatch,env,now:()=>Date.parse('2026-11-29T02:00:00+07:00')})
 const result=await run();assert.equal(result.status,'partial');assert.equal(result.lessons_pending,1);assert.equal(result.knowledge_published,false);assert.equal(calls,1);assert.equal(finished.requested.length,10);assert.equal(finished.saved.length,1)
})
test('daily batch hands failed provider work back to persistent queue without retrying',async()=>{
 let calls=0,saved
 const teachBatch=createShadowAcademyGeminiBatchTeacher({env,generateStructured:async()=>{calls++;throw new Error('quota')}})
 const queue={state:async()=>({records:[],queueSize:0}),enqueue:async()=>10,claim:async()=>({status:'claimed',questions}),finish:async(day,requested,lessons)=>{saved=lessons;return {status:'failed',saved:0}}}
 const result=await createShadowAcademyDailyBatch({queue,teachBatch,env,now:()=>Date.parse('2026-11-29T02:00:00+07:00')})()
 assert.equal(result.status,'failed');assert.deepEqual(saved,[]);assert.equal(calls,1)
})
