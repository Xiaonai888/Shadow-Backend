import test from 'node:test'
import assert from 'node:assert/strict'
import {promotionActiveDays,promotionStoryFormat,promotionFormatPreference} from '../src/services/telegramPromotion/contentRotationV2.service.js'
import {isRecommendationEligible,isShortCompleted,selectRecommendationGroup} from '../src/services/telegramPromotion/recommendationV2.service.js'
import {validatePromotionContextV2} from '../src/services/telegramPromotion/validateV2.service.js'
const now=Date.parse('2026-11-30T14:00:00Z'),day=86400000
const at=n=>new Date(now-n*day).toISOString()
function make(id,type='manga',age=60,patch={}){
  return {story:{id,title:`Story ${id}`,story_language:'Khmer',story_type:type,story_status:'Ongoing',status:'published',author_id:`author-${id}`,cover_url:`https://example.com/${id}.jpg`,main_genre:'Romance',total_views:10,...patch},episode:{id:`ep-${id}`,story_id:id,status:'published',first_published_at:at(age),published_at:at(age)},publishedEpisodeCount:6,authorLastActiveAt:at(age),lastEpisodePublishedAt:at(age),activity7:5}
}
const eligible=c=>isRecommendationEligible(c,{language:'km',now})
const validate=(c,topic='hidden')=>validatePromotionContextV2({context:c,language:'km',postType:'solo',topic,now}).eligible
const select=(candidates,options={})=>selectRecommendationGroup({candidates,language:'km',topic:'hidden',now,count:3,...options})
test('Manga window inclusive 90 days, Novel and Chat Story inclusive 30',()=>{
  for(const [type,limit] of [['manga',90],['novel',30],['chat_story',30]]){
    assert.equal(promotionActiveDays({story_type:type}),limit)
    for(const age of [limit,limit+1]){const c=make(type,type,age);assert.equal(eligible(c),age===limit);assert.equal(validate(c),age===limit)}
  }
})
test('Both author activity and last episode must be inside window',()=>{
  for(const key of ['authorLastActiveAt','lastEpisodePublishedAt'])for(const value of [at(91),at(-1),null]){
    const c={...make('a'),[key]:value};assert.equal(eligible(c),false);assert.equal(validate(c),false)
  }
})
test('Completed Manga is exempt from inactivity, but requires five published episodes',()=>{
  const c=make('a','manga',365,{story_status:'Completed'})
  assert.equal(eligible(c),true);assert.equal(validate(c),true)
  assert.equal(eligible({...c,publishedEpisodeCount:4}),false);assert.equal(validate({...c,publishedEpisodeCount:4}),false)
})
test('Adult Manga, unapproved exclusive, and other language are still blocked',()=>{
  for(const patch of [{is_adult:true},{story_language:'English'},{is_shadow_exclusive:true,exclusive_status:'pending'}]){
    const c=make('a','manga',60,patch);assert.equal(eligible(c),false);assert.equal(validate(c),false)
  }
})
test('Short Manga requires Completed and five to nine episodes',()=>{
  for(const status of ['Completed','Ongoing'])for(const n of [4,5,9,10]){
    const c={...make('a','manga',60,{story_status:status}),publishedEpisodeCount:n}
    const expected=status==='Completed'&&n>=5&&n<=9
    assert.equal(isShortCompleted(c),expected);assert.equal(validate(c,'short'),expected)
  }
})
test('Monday to Sunday rotation, Cambodia local date encoded in slot key',()=>{
  const days=[['novel','chat_story'],['manga','novel'],['chat_story','manga'],['novel','chat_story'],['manga','novel'],['chat_story','manga'],[null,null]]
  days.forEach((types,i)=>{const date=new Date(Date.UTC(2026,10,30+i)).toISOString().slice(0,10);assert.deepEqual(['11','18'].map(h=>promotionFormatPreference(`${date}T${h}:00`)),types);assert.equal(promotionFormatPreference(`${date}T21:00`),null)})
  assert.equal(promotionFormatPreference('2026-02-30T11:00'),null)
  assert.equal(promotionStoryFormat({story_type:'short_novel'}),'novel')
})
test('Daytime preferred format is selected first, with mixed fallback',()=>{
  const rows=[make('a','novel',10),make('b','chat_story',10),make('c','manga'),make('d','manga')]
  const r=select(rows,{preferredType:'manga'}).stories
  assert.equal(r.length,3);assert.deepEqual(r.slice(0,2).map(c=>c.story.story_type),['manga','manga'])
  assert.equal(select(rows.slice(0,3),{preferredType:'manga'}).stories.length,3)
})
test('Night group contains one of each available format',()=>{
  const rows=[...Array.from({length:5},(_,i)=>make(`n${i}`,'novel',10)),make('chat','chat_story',10),make('m','manga')]
  const r=select(rows,{topic:'night'}).stories
  assert.equal(r.length,3);assert.equal(new Set(r.map(c=>promotionStoryFormat(c.story))).size,3)
})
test('Night mix never bypasses today/yesterday exposure or five episode rule',()=>{
  const rows=[make('n1','novel',10),make('n2','novel',10),make('n3','novel',10),make('chat','chat_story',10),{...make('m','manga'),publishedEpisodeCount:4}]
  const r=select(rows,{topic:'night',history:[{language:'km',storyId:'chat',status:'sent',sentAt:at(1)}]}).stories
  assert.equal(r.length,3);assert.ok(r.every(c=>c.story.story_type==='novel'))
})
