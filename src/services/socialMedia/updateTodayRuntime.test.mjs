import test from 'node:test'
import assert from 'node:assert/strict'
import {createUpdateTodayRuntimeLoader} from './updateTodayRuntime.service.js'
const storyId='11111111-1111-1111-1111-111111111111',episodeId='22222222-2222-2222-2222-222222222222'
const content={version:1,language:'km',kind:'update',format:'cover',caption:'hello',captionId:null,stories:[{id:storyId,episodeId,title:'title',url:`https://www.shadowerabook.site/story/${storyId}`}],photos:['https://cdn.example.org/a.jpg']}
const input={job:{post_kind:'update',shared_source_queue_id:storyId,language:'km'},items:[{story_id:storyId,episode_id:episodeId}],platform:'facebook'}
const make=(raw,current=content)=>createUpdateTodayRuntimeLoader({db:{rpc:async()=>({data:raw})},loadPost:async()=> 'legacy',loadContent:async()=>current,adaptPost:({content})=>content.caption})
test('snapshot with unchanged current content',async()=>assert.equal(await make(content)(input),'hello'))
test('changed content rejected',async()=>assert.equal(await make(content,{...content,caption:'changed'})(input),null))
test('missing snapshot uses legacy',async()=>assert.equal(await make(null)(input),'legacy'))
test('other platform uses legacy',async()=>assert.equal(await make(content)({...input,platform:'instagram'}),'legacy'))
