import test from 'node:test'
import assert from 'node:assert/strict'
import { createPromotionSourceV2,promotionRotationForSeed } from '../src/services/telegramPromotion/sourceV2.service.js'
import { selectSoloV2,createPromotionOptionalV2 } from '../src/services/telegramPromotion/optionalV2.service.js'
import { createPromotionSlotExecutorV2 } from '../src/services/telegramPromotion/slotExecutorV2.service.js'
import { createPromotionBoundedSourceV2 } from '../src/services/telegramPromotion/boundedSourceV2.service.js'
const now=Date.parse('2026-11-28T14:00:00Z')
const args={language:'km',topic:'night',seed:'2026-11-28T21:00:night',now,count:3,maxPages:3}
const data=(scanned,candidates=[],history=[],captions=[])=>({data:{scanned,candidates,history,captions}})
const timeout={error:{code:'57014',message:'canceling statement due to statement timeout'}}
const candidate=(id,language='km',adult=false)=>({story:{id,title:`Story ${id}`,author_id:`a${id}`,cover_url:`https://example.com/${id}.jpg`,story_language:language,status:'published',story_status:'completed',story_type:'novel',is_adult:adult,total_views:10},episode:{id:`e${id}`,story_id:id,status:'published',first_published_at:'2026-10-01T00:00:00Z'},publishedEpisodeCount:6,activity7:10})
const typed=(id,type)=>{const row=candidate(id);row.story.story_type=type;return row}
function setup(responses,opts={}){const calls=[];const db={async rpc(name,params){calls.push({name,...params});assert.ok(responses.length,'unexpected RPC');return responses.shift()}};return {calls,source:createPromotionBoundedSourceV2(db,opts)}}
test('main source preserves candidate contract and stops after enough eligible stories',async()=>{const {calls,source}=setup([data(100,[candidate('1'),typed('2','chat_story'),typed('3','manga')])]);const r=await source.candidates(args);assert.equal(r.selection.stories.length,3);assert.equal(calls.length,1);assert.equal(calls[0].p_limit,100);assert.equal(calls[0].name,'telegram_promotion_v2_bounded_candidate_page')})
test('timeout reduces batch size without skipping offset',async()=>{const alerts=[];const {calls,source}=setup([timeout,data(25),data(2,[candidate('1'),candidate('2')])],{onError:e=>alerts.push(e)});const r=await source.candidates(args);assert.deepEqual(calls.map(c=>[c.p_offset,c.p_limit]),[[0,100],[0,25],[25,25]]);assert.equal(r.diagnostics.timeouts,1);assert.equal(alerts.length,1);assert.equal(r.exhausted,true)})
test('fallback starts with 25 and retries with 10',async()=>{const {calls,source}=setup([timeout,data(0)],{stage:'fallback'});await source.candidates(args);assert.deepEqual(calls.map(c=>c.p_limit),[25,10])})
test('minimum size timeout surfaces error instead of claiming an empty pool',async()=>{const {source,calls}=setup([timeout,timeout,timeout]);await assert.rejects(source.candidates(args),/statement timeout/);assert.equal(calls.length,3)})
test('non-timeout errors are not silently retried',async()=>{const {source,calls}=setup([{error:{code:'42883',message:'function does not exist'}}]);await assert.rejects(source.candidates(args),/function does not exist/);assert.equal(calls.length,1)})
test('language, adult safety and active history remain enforced',async()=>{const rows=[candidate('1'),candidate('2'),candidate('3'),candidate('4'),candidate('5','en'),candidate('6','km',true)];const h=[{language:'km',story_id:'1',status:'sending'}];const {source}=setup([data(6,rows,h)]);const r=await source.candidates(args);assert.equal(r.candidates.length,4);assert.deepEqual(r.selection.stories.map(c=>c.story.id).sort(),['2','3','4'])})
test('max pages bounds database requests',async()=>{const {source,calls}=setup([data(100),data(100),data(100)]);const r=await source.candidates(args);assert.equal(r.pages,3);assert.equal(calls.length,3);assert.equal(r.exhausted,false);assert.equal(r.selection.reason,'insufficient_eligible_stories')})
test('invalid response fails closed',async()=>{const {source}=setup([data(101)]);await assert.rejects(source.candidates(args),/Invalid bounded candidate response/)})

test('scheduled rotation follows Cambodia day and slot',()=>{
  assert.deepEqual(promotionRotationForSeed('2026-11-30T11:00:gl','gl'),{preferredType:'novel',mixFormats:false})
  assert.deepEqual(promotionRotationForSeed('2026-11-30T18:00:gl','gl'),{preferredType:'chat_story',mixFormats:false})
  assert.deepEqual(promotionRotationForSeed('2026-12-01T11:00:gl','gl'),{preferredType:'manga',mixFormats:false})
  assert.deepEqual(promotionRotationForSeed('2026-12-06T11:00:gl','gl'),{preferredType:null,mixFormats:true})
  assert.deepEqual(promotionRotationForSeed('not-a-slot','gl'),{preferredType:null,mixFormats:false})
})
test('night searches next page for missing formats in main and bounded sources',async()=>{
  for(const create of [createPromotionSourceV2,createPromotionBoundedSourceV2]){
    const calls=[];const pages=[data(100,[candidate('1'),candidate('2'),candidate('3')]),data(2,[typed('4','chat_story'),typed('5','manga')])]
    const source=create({rpc:async(n,p)=>{calls.push(p.p_offset);return pages.shift()}})
    const r=await source.candidates(args)
    assert.deepEqual(calls,[0,100]);assert.equal(new Set(r.selection.stories.map(c=>c.story.story_type)).size,3)
  }
})
test('daytime selection prefers manga but can fill with other types',async()=>{
  const rows=[candidate('1'),candidate('2'),candidate('3'),typed('4','manga'),typed('5','manga')]
  const opts={...args,topic:'completed',seed:'2026-12-01T11:00:completed'}
  for(const create of [createPromotionSourceV2,createPromotionBoundedSourceV2]){
    const r=await create({rpc:async()=>data(5,rows)}).candidates(opts)
    assert.equal(r.selection.stories.length,3);assert.equal(r.selection.stories.filter(c=>c.story.story_type==='manga').length,2)
  }
  const solos=selectSoloV2({candidates:rows,language:'km',topic:'completed',now,preferredType:'manga'})
  assert.equal(solos[0].story.story_type,'manga')
})
test('no preferred format does not prevent a valid group',async()=>{
  const {source}=setup([data(3,[candidate('1'),candidate('2'),candidate('3')])])
  const r=await source.candidates({...args,topic:'completed',seed:'2026-12-01T11:00:completed'})
  assert.equal(r.selection.stories.length,3)
})
test('both slot executors retain mixed night format selection',async()=>{
  const date=Date.parse('2026-11-28T21:00:00+07:00'),slot={kind:'night',slotKey:'2026-11-28T21:00',dueAt:date,expiresAt:date+10800000}
  const rows=[candidate('1'),candidate('2'),candidate('3'),typed('4','manga'),typed('5','chat_story')]
  const queued=[];const deps={db:{rpc:async()=>({data:{existingId:null,updateCount:0,daytimeCount:0,recentTopics:[]}})},source:{candidates:async()=>({candidates:rows,history:[],captionHistory:[]})},storySource:{load:async()=>null},queue:{enqueueOptional:async p=>{queued.push(p);return 'job'}},messageBuilder:{build:async()=>null}}
  const settings={enabled:true,language:'km'}
  await createPromotionOptionalV2(deps).enqueue({settings,slot,now:date})
  await createPromotionSlotExecutorV2({...deps,clock:()=>date})({settings,slot,now:date,stage:'fallback'})
  assert.equal(queued.length,2);for(const job of queued)assert.equal(new Set(job.candidates.map(c=>c.story.story_type)).size,3)
})
