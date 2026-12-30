import test from 'node:test'
import assert from 'node:assert/strict'
import {createUpdateTodayRuntimeLoader} from './updateTodayRuntime.service.js'
const storyId='11111111-1111-1111-1111-111111111111',episodeId='22222222-2222-2222-2222-222222222222'
const content={version:1,language:'km',kind:'update',format:'cover',caption:'hello',captionId:null,stories:[{id:storyId,episodeId,title:'title',url:`https://www.shadowerabook.site/story/${storyId}`}],photos:['https://cdn.example.org/a.jpg']}
const input={job:{post_kind:'update',shared_source_queue_id:storyId,language:'km'},items:[{story_id:storyId,episode_id:episodeId}],platform:'facebook'}
const make=(raw,current=content)=>createUpdateTodayRuntimeLoader({db:{rpc:async()=>{if(raw instanceof Error)throw raw;return {data:raw}}},loadPost:async()=> 'legacy',loadContent:async()=>current,adaptPost:({content})=>content.caption})
test('unchanged snapshot',async()=>assert.equal(await make(content)(input),'hello'))
test('changed caption uses current content',async()=>assert.equal(await make(content,{...content,caption:'changed'})(input),'changed'))
test('ineligible content never reused',async()=>assert.equal(await make(content,null)(input),null))
test('invalid snapshot uses current content',async()=>assert.equal(await make({...content,version:99},{...content,caption:'fresh'})(input),'fresh'))
test('missing snapshot uses canonical legacy loader',async()=>assert.equal(await make(null)(input),'legacy'))
test('snapshot read failure uses canonical legacy loader',async()=>assert.equal(await make(new Error('offline'))(input),'legacy'))
test('other platform uses legacy',async()=>assert.equal(await make(content)({...input,platform:'instagram'}),'legacy'))
test('invalid item count rejected',async()=>assert.equal(await make(content)({...input,items:[]}),null))
