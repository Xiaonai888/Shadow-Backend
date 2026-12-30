import test from 'node:test'
import assert from 'node:assert/strict'
import {createUpdateTodaySnapshotLoader} from './updateTodaySnapshotLoader.service.js'
const storyId='11111111-1111-1111-1111-111111111111',episodeId='22222222-2222-2222-2222-222222222222'
const input={job:{post_kind:'update',shared_source_queue_id:'source',language:'km'},items:[{story_id:storyId,episode_id:episodeId}],platform:'facebook'}
const snapshot={version:1,kind:'update',language:'km',format:'cover',caption:'Test',captionId:null,stories:[{id:storyId,episodeId,title:'Test',url:`https://www.shadowerabook.site/story/${storyId}`}],photos:['https://cdn.example.org/cover.jpg']}
const make=(overrides={})=>createUpdateTodaySnapshotLoader({loadPost:async()=> 'legacy',readSnapshot:async()=>snapshot,validateCurrent:async()=>true,adaptPost:({content})=>content,...overrides})
test('reuses canonical snapshot',async()=>assert.equal((await make()(input)).caption,'Test'))
test('missing snapshot uses existing loader',async()=>assert.equal(await make({readSnapshot:async()=>null})(input),'legacy'))
test('revoked content fails closed',async()=>assert.equal(await make({validateCurrent:async()=>false})(input),null))
test('other platforms unchanged',async()=>assert.equal(await make()({...input,platform:'instagram'}),'legacy'))
test('wrong identity rejected',async()=>assert.rejects(make()({...input,items:[{story_id:episodeId,episode_id:episodeId}]}),/SNAPSHOT_INVALID/))
