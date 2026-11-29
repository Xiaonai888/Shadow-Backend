import test from 'node:test'
import assert from 'node:assert/strict'
import {normalizeAcademyPublicStory} from './shadowAcademyStoryInput.js'
import {validateAcademyStoryMemory,createShadowAcademyStoryMemory} from './shadowAcademyStoryMemory.js'
import {recommendAcademyStories} from './shadowAcademyRecommendation.js'
import {createShadowAcademyStoryIntelligence} from './shadowAcademyStoryIntelligence.service.js'

const id='00000000-0000-4000-8000-000000000001'
const other='00000000-0000-4000-8000-000000000002'
const description='A young traveler waits for a train during a storm. A mysterious letter forces her to reconsider the future she had planned.'
const row=(extra={})=>({id,status:'published',reader_visible:true,is_adult:false,is_shadow_exclusive:false,title:'A fictional story',story_language:'km',story_type:'novel',main_genre:'Romance',tags:['Drama'],relationship_groups:['BL'],total_episodes:12,story_status:'Completed',fully_free_verified:true,description,updated_at:'2026-11-29T00:00:00Z',...extra})
const memory=(extra={})=>({story_id:id,source_version:normalizeAcademyPublicStory(row()).source_version,status:'approved',reviewed_for_reader:true,spoiler_free:true,source_kind:'public_description',language:'km',summary:'An unexpected message challenges a traveler’s hopes and plans.',...extra})
const prefs={language:'km',genre:'romance',short:true,completed:true,free:true}
const service=(overrides={})=>createShadowAcademyStoryIntelligence({listVisibleStories:async()=>[row()],readVisibleStory:async()=>row(),readApprovedMemory:async()=>memory(),...overrides})

test('metadata excludes drafts, adult, exclusive, and unverified visibility',()=>{
 for(const extra of [{status:'draft'},{is_adult:true},{is_adult:null},{is_shadow_exclusive:true},{reader_visible:false},{reader_visible:undefined},{total_episodes:0}])assert.equal(normalizeAcademyPublicStory(row(extra)),null)
})
test('recommendation respects all hard constraints and does not leak description',()=>{
 const matches=recommendAcademyStories([row({id:other,total_episodes:22}),row({story_language:'en'}),row({fully_free_verified:false}),row({story_status:'ongoing'}),row()],prefs)
 assert.equal(matches.length,1);assert.equal(matches[0].story_id,id);assert.ok(!Object.hasOwn(matches[0],'description'));assert.deepEqual(matches[0].reasons,['language','genre','short','completed','fully_free'])
})
test('free subset or default access_type free is not proof of whole story free',()=>{
 assert.equal(recommendAcademyStories([row({fully_free_verified:undefined,access_type:'free',has_free_episode:true,free_episode_count:5})],prefs).length,0)
})
test('genre matches tags or relationship groups, never guesses',()=>{
 assert.equal(recommendAcademyStories([row()],{language:'km',genre:'BL'}).length,1)
 assert.equal(recommendAcademyStories([row()],{language:'km',genre:'Horror'}).length,0)
})
test('bounds input, deduplicates and keeps story provider order',()=>{
 assert.throws(()=>recommendAcademyStories(Array.from({length:51},()=>row()),prefs))
 assert.throws(()=>recommendAcademyStories([row()],{...prefs,limit:6}))
 assert.deepEqual(recommendAcademyStories([row({id:other}),row({id:other}),row()],prefs).map(x=>x.story_id),[other,id])
})
test('summary must be approved, public-source, same language and version',()=>{
 const story=normalizeAcademyPublicStory(row());assert.ok(validateAcademyStoryMemory(memory(),story))
 for(const extra of [{status:'pending_review'},{reviewed_for_reader:false},{spoiler_free:false},{source_kind:'episode'},{language:'en'},{source_version:'a'.repeat(64)},{story_id:other}])assert.equal(validateAcademyStoryMemory(memory(extra),story),null)
 assert.equal(validateAcademyStoryMemory(memory(),normalizeAcademyPublicStory(row({description:'Revised premise'}))),null)
})
test('rejects exact or long contiguous copies of public description',()=>{
 const story=normalizeAcademyPublicStory(row());assert.equal(validateAcademyStoryMemory(memory({summary:description}),story),null)
 assert.equal(validateAcademyStoryMemory(memory({summary:'Read this: '+description.slice(0,65)}),story),null)
})
test('memory fetch only by story and current version',async()=>{
 const story=normalizeAcademyPublicStory(row());let args
 const m=createShadowAcademyStoryMemory({readApproved:async input=>{args=input;return memory()}})
 assert.ok(await m.read(story));assert.deepEqual(args,{storyId:id,sourceVersion:story.source_version})
})
test('summary returns only reviewed teaser and no episode material',async()=>{
 const result=await service().summarize({storyId:id});assert.equal(result.status,'summary_available');assert.equal(result.summary,memory().summary);assert.equal(result.external_requests,0);assert.ok(!Object.hasOwn(result,'description'))
})
test('locked or unavailable sources do not read memory',async()=>{
 let calls=0;const result=await service({readVisibleStory:async()=>row({reader_visible:false}),readApprovedMemory:async()=>{calls++;return memory()}}).summarize({storyId:id})
 assert.equal(result.status,'not_available');assert.equal(calls,0)
})
test('summary rechecks current publication and version before returning',async()=>{
 let calls=0;const result=await service({readVisibleStory:async()=>++calls===1?row():row({description:'new premise'})}).summarize({storyId:id});assert.equal(result.status,'summary_unavailable');assert.equal(result.summary,null)
})
test('missing summary is not replaced by copied source text',async()=>{
 const result=await service({readApprovedMemory:async()=>null}).summarize({storyId:id});assert.equal(result.summary,null);assert.equal(result.status,'summary_unavailable')
})
test('no matches does not relax preferences and provider read is bounded',async()=>{
 let args;const result=await service({listVisibleStories:async input=>{args=input;return [row({fully_free_verified:false})]}}).recommend(prefs);assert.equal(result.status,'no_verified_matches');assert.equal(args.limit,50);assert.deepEqual(result.stories,[]);assert.equal(result.external_requests,0)
})
