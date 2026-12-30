import test from 'node:test'
import assert from 'node:assert/strict'
import {createUpdateTodaySelectionRuntime} from './updateTodaySelectionRuntime.service.js'
import {createUpdateTodaySnapshotStore} from './updateTodaySnapshotStore.service.js'
import {createUpdateTodayRuntimeLoader} from './updateTodayRuntime.service.js'
const id='11111111-1111-1111-1111-111111111111',storyId='22222222-2222-2222-2222-222222222222',episodeId='33333333-3333-3333-3333-333333333333'
const job={id,kind:'update',language:'km',attempts:1,due_at:'2026-12-30T01:00:00Z',story_id:storyId,episode_id:episodeId}
const content={language:'km',kind:'update',format:'cover',caption:'Update',captionId:null,stories:[{id:storyId,episodeId,title:'Story',url:`https://www.shadowerabook.site/story/${storyId}`}],photos:['https://cdn.example.org/cover.jpg']}
for(const scenario of ['unchanged','revoked','changed','missing'])test(`selection to worker: ${scenario}`,async()=>{
 let saved=null,legacy=0,adapted=0
 const db={async rpc(name,args){assert.equal(args.p_queue,id);if(name==='shared_promotion_snapshot_write_v12'){assert.equal(args.p_attempt,1);saved=JSON.parse(JSON.stringify(args.p_content));return {data:true}}assert.equal(name,'shared_promotion_snapshot_read_v12');return {data:saved}}}
 const selection=createUpdateTodaySelectionRuntime({selectionStore:{stage:async()=>({state:'staged'})},snapshotStore:createUpdateTodaySnapshotStore(db),loadContent:async()=>content,enabled:()=>true})
 assert.equal((await selection.stage(job)).state,'staged');assert.equal(saved.version,1)
 if(scenario==='missing')saved=null
 const loader=createUpdateTodayRuntimeLoader({db,loadPost:async()=>{legacy++;return 'legacy'},loadContent:async()=>scenario==='revoked'?null:scenario==='changed'?{...content,caption:'Changed'}:content,adaptPost:({content})=>{adapted++;return content.caption}})
 const result=await loader({job:{post_kind:'update',language:'km',shared_source_queue_id:id},items:[{story_id:storyId,episode_id:episodeId}],platform:'facebook'})
 assert.equal(result,scenario==='unchanged'?'Update':scenario==='changed'?'Changed':scenario==='missing'?'legacy':null)
 assert.equal(legacy,Number(scenario==='missing'));assert.equal(adapted,Number(scenario==='unchanged'||scenario==='changed'))
})
