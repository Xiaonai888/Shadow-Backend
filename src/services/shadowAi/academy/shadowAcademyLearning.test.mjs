import test from 'node:test'
import assert from 'node:assert/strict'
import { ACADEMY_CATEGORIES } from './shadowAcademyKnowledgeInput.js'
import { ACADEMY_CURRICULUM, getAcademyObjective } from './shadowAcademyCurriculum.js'
import { academyQuestionKey, generateAcademyQuestion } from './shadowAcademyQuestionGenerator.js'
import { createAcademyLearningDedup } from './shadowAcademyLearningDedup.js'
import { planAcademyLearning } from './shadowAcademyLearningDirector.js'

test('curriculum is isolated, unique and compatible with knowledge categories',()=>{
 assert.equal(ACADEMY_CURRICULUM.length,42)
 assert.equal(new Set(ACADEMY_CURRICULUM.map(x=>x.id)).size,42)
 for(const row of ACADEMY_CURRICULUM){assert.ok(ACADEMY_CATEGORIES.includes(row.category));assert.ok(row.prerequisites.every(x=>getAcademyObjective(x)?.level===row.level-1));assert.ok(!row.id.includes('preorder'))}
})
test('autonomous planning produces ten public synthetic questions without reader input or external requests',()=>{
 const result=planAcademyLearning()
 assert.equal(result.questions.length,10)
 assert.equal(result.external_requests,0)
 assert.equal(result.reader_fallback_enabled,false)
 assert.ok(result.questions.every(x=>x.level===1&&x.scope==='general_intelligence'))
 assert.deepEqual(result,planAcademyLearning())
})
test('normalization detects punctuation and spacing variations',()=>{
 assert.equal(academyQuestionKey('  HOW   are you? '),academyQuestionKey('how are you！'))
 assert.equal(academyQuestionKey('សួស្តី?'),academyQuestionKey('សួស្តី!'))
})
test('same objective is blocked even with different wording and absent hash',()=>{
 const candidate=generateAcademyQuestion('communication.natural_reply')
 const index=createAcademyLearningDedup({records:[{objective_id:candidate.id,status:'pending_review'}]})
 const alternate={...candidate,question:'How to greet someone naturally?'}
 alternate.question_key=academyQuestionKey(alternate.question)
 assert.equal(index.check(alternate),'pending_review')
})
test('approved and administrator-confirmed coverage skip already learned objectives',()=>{
 const result=planAcademyLearning({records:[{objective_id:'communication.natural_reply',status:'approved'}],answeredObjectiveIds:['safety.grounded_facts']})
 assert.ok(!result.questions.some(x=>['communication.natural_reply','safety.grounded_facts'].includes(x.id)))
 assert.ok(result.questions.some(x=>x.id==='communication.adaptive_tone'))
})
test('exact known answer prevents a duplicate request without granting mastery',()=>{
 const candidate=generateAcademyQuestion('communication.natural_reply')
 const index=createAcademyLearningDedup({answeredQuestions:[candidate.question]})
 assert.equal(index.check(candidate),'duplicate_text')
 assert.equal(index.mastered(candidate.id),false)
})
test('measured weak skills get priority and prerequisites remain enforced',()=>{
 const result=planAcademyLearning({assessments:{author:0},limit:1})
 assert.equal(result.questions[0].id,'author.creative_brainstorm')
 assert.ok(!result.questions.some(x=>x.level>1))
})
test('queue capacity is bounded and zero budget performs no work',()=>{
 assert.equal(planAcademyLearning({queueSize:29}).questions.length,1)
 assert.equal(planAcademyLearning({queueSize:30}).questions.length,0)
 assert.equal(planAcademyLearning({limit:0}).questions.length,0)
 assert.throws(()=>planAcademyLearning({limit:11}))
})
test('rejected questions stay blocked until explicitly allowed to retry',()=>{
 const id='communication.natural_reply',q=generateAcademyQuestion(id)
 assert.equal(createAcademyLearningDedup({records:[{objective_id:id,status:'rejected'}]}).check(q),'rejected')
 assert.equal(createAcademyLearningDedup({records:[{objective_id:id,status:'retry_allowed',question_key:q.question_key}]}).check(q),'new')
})
test('full known curriculum yields no further questions',()=>{
 const result=planAcademyLearning({answeredObjectiveIds:ACADEMY_CURRICULUM.map(x=>x.id)})
 assert.equal(result.status,'nothing_to_enqueue')
 assert.equal(result.questions.length,0)
})
test('invalid state and assessment fail closed',()=>{
 assert.throws(()=>planAcademyLearning({assessments:{preorder:20}}))
 assert.throws(()=>planAcademyLearning({assessments:{story:101}}))
 assert.throws(()=>createAcademyLearningDedup({records:[{objective_id:'preorder.price',status:'approved'}]}))
 assert.throws(()=>createAcademyLearningDedup({records:[{objective_id:'story.spoiler_free_summary',status:'queued'},{objective_id:'story.spoiler_free_summary',status:'approved'}]}))
})
