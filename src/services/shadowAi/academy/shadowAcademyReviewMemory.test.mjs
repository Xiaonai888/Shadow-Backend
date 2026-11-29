import test from 'node:test'
import assert from 'node:assert/strict'
import {createShadowAcademyLessonReview,createAcademyReviewedSkillEngine} from './shadowAcademyLessonReview.service.js'
import {createShadowAcademyStoryMemoryStore} from './shadowAcademyStoryMemoryStore.service.js'
import {normalizeAcademyPublicStory} from './shadowAcademyStoryInput.js'

const lesson={objective_id:'communication.natural_reply',intent:'Greet readers',decision_rules:['Match language'],response_patterns:['Hello there','Hi there'],common_mistakes:['Repeat wording'],restrictions:['Do not invent facts'],practice:{question:'A reader says hello.',expected_behaviors:['Reply naturally']}}
const pending={objective_id:lesson.objective_id,status:'pending_review',run_day:'2026-11-29',lesson}
const profile={language:'en',patterns:['Hello! What are you reading?','Hi there! Looking for a story?'],reviewed_for_reader:true}
const dbMock=handler=>({rpc(name,args){return {abortSignal:async()=>({data:await handler(name,args),error:null})}}})
const id='00000000-0000-4000-8000-000000000001'
const story={id,status:'published',reader_visible:true,is_adult:false,is_shadow_exclusive:false,title:'A fictional story',story_language:'km',story_type:'novel',main_genre:'Romance',total_episodes:12,story_status:'Completed',description:'A young traveler waits for a train during a storm. A mysterious letter forces her to reconsider the future she had planned.',updated_at:'2026-11-29T00:00:00Z'}
const sourceVersion=normalizeAcademyPublicStory(story).source_version
const summary='An unexpected message challenges a traveler’s hopes and plans.'
const publication={storyId:id,sourceVersion,expectedRevision:0,summary,reviewedForReader:true,spoilerFree:true}

test('review list is bounded and rejects unexpected states',async()=>{
 const service=createShadowAcademyLessonReview({db:dbMock((name,args)=>{assert.equal(name,'shadow_ai_academy_review_list_v1');assert.equal(args.p_limit,10);return {rows:[pending],has_more:false,next_after:null}})})
 assert.deepEqual((await service.list()).rows,[pending]);await assert.rejects(service.list({limit:11}));await assert.rejects(service.list({status:'approved'}),{code:'SHADOW_AI_ACADEMY_UNAVAILABLE'})
})
test('approval sends expected snapshot and explicitly reviewed patterns',async()=>{
 const service=createShadowAcademyLessonReview({db:dbMock((name,args)=>{assert.equal(name,'shadow_ai_academy_review_v1');assert.deepEqual(args.p_expected_lesson,lesson);assert.equal(args.p_expected_day,pending.run_day);assert.deepEqual(args.p_profiles,[{language:'en',patterns:profile.patterns}]);return {ok:true,objective_id:lesson.objective_id,status:'approved'}})})
 assert.equal((await service.review('admin',{expected:pending,action:'approve',profiles:[profile]})).status,'approved')
})
test('unsafe, unreviewed and duplicate patterns cannot reach database',async()=>{
 let calls=0;const service=createShadowAcademyLessonReview({db:dbMock(()=>{calls++})})
 for(const profiles of [[{...profile,reviewed_for_reader:false}],[{...profile,patterns:['Hi','https://example.com']}],[profile,profile]])await assert.rejects(service.review('admin',{expected:pending,action:'approve',profiles}),{code:'SHADOW_AI_ACADEMY_INVALID'})
 await assert.rejects(service.review('admin',{expected:pending,action:'revoke'}));assert.equal(calls,0)
})
test('stale approval and overlapping reader profile conflict fail closed',async()=>{
 for(const code of ['SHADOW_AI_ACADEMY_CONFLICT','SHADOW_AI_ACADEMY_PROFILE_CONFLICT']){
 const service=createShadowAcademyLessonReview({db:dbMock(()=>({ok:false,code}))});await assert.rejects(service.review('admin',{expected:pending,action:'approve'}),{code,statusCode:409})}
})
test('reject, retry and revoke transitions do not publish profiles',async()=>{
 for(const [status,action,next] of [['pending_review','reject','rejected'],['rejected','retry','retry_allowed'],['approved','revoke','rejected']]){
 const service=createShadowAcademyLessonReview({db:dbMock((name,args)=>{assert.deepEqual(args.p_profiles,[]);return {ok:true,objective_id:lesson.objective_id,status:next}})})
 assert.equal((await service.review('admin',{expected:{...pending,status},action})).status,next)}
})
test('approved database profiles are actually used by the existing skill engine',async()=>{
 const row={...profile,objective_id:lesson.objective_id,lesson,status:'approved',version:1,intent:'greeting'}
 const review=createShadowAcademyLessonReview({db:dbMock(()=>[row])});const engine=await createAcademyReviewedSkillEngine(review)
 assert.equal(engine.respond({message:'Hello',language:'en',variant:1}).text,profile.patterns[1]);assert.equal(engine.respond({message:'Pre-order a book',language:'en'}).kind,'protected_route')
 const bad=createShadowAcademyLessonReview({db:dbMock(()=>[{...row,status:'pending_review'}])});await assert.rejects(bad.readApprovedProfiles())
})
test('story summary publish uses only validated public description and expected revision',async()=>{
 const service=createShadowAcademyStoryMemoryStore({readVisibleStory:async()=>story,db:dbMock((name,args)=>{assert.equal(name,'shadow_ai_academy_story_memory_write_v1');assert.equal(args.p_summary,summary);assert.equal(args.p_expected_revision,0);assert.equal(args.p_source_version,sourceVersion);assert.ok(!JSON.stringify(args).includes(story.description));return {ok:true,story_id:id,revision:1}})})
 assert.deepEqual(await service.publish('admin',publication),{story_id:id,revision:1})
})
test('no story memory write for copied text, stale source or inaccessible story',async()=>{
 let calls=0;const db=dbMock(()=>{calls++});const service=createShadowAcademyStoryMemoryStore({db,readVisibleStory:async()=>story})
 await assert.rejects(service.publish('admin',{...publication,summary:story.description}),{statusCode:400});await assert.rejects(service.publish('admin',{...publication,sourceVersion:'a'.repeat(64)}),{statusCode:409});await assert.rejects(service.publish('admin',{...publication,spoilerFree:false}),{statusCode:400})
 const restricted=createShadowAcademyStoryMemoryStore({db,readVisibleStory:async()=>({...story,is_adult:true})});await assert.rejects(restricted.publish('admin',publication),{statusCode:404});assert.equal(calls,0)
})
test('read only returns exact approved memory, missing stays null',async()=>{
 const result={story_id:id,source_version:sourceVersion,language:'km',summary,revision:1,status:'approved',reviewed_for_reader:true,spoiler_free:true,source_kind:'public_description'}
 const service=createShadowAcademyStoryMemoryStore({readVisibleStory:async()=>story,db:dbMock((name,args)=>args.p_source_version===sourceVersion?result:null)})
 assert.deepEqual(await service.readApproved({storyId:id,sourceVersion}),result);assert.equal(await service.readApproved({storyId:id,sourceVersion:'a'.repeat(64)}),null)
})
test('revocation does not need access to an unpublished story and increments revision',async()=>{
 const service=createShadowAcademyStoryMemoryStore({readVisibleStory:async()=>{throw Error('must not read')},db:dbMock((name,args)=>{assert.equal(name,'shadow_ai_academy_story_memory_revoke_v1');assert.equal(args.p_expected_revision,1);return {ok:true,story_id:id,revision:2}})})
 assert.equal((await service.revoke('admin',{storyId:id,expectedRevision:1})).revision,2)
})
