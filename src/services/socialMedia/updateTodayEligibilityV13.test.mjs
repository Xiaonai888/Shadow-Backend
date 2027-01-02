import test from 'node:test'
import assert from 'node:assert/strict'
import {createSocialPromotionContentSource} from './socialPromotionContentSource.service.js'
const storyId='11111111-1111-4111-8111-111111111111'
const episodeId='22222222-2222-4222-8222-222222222222'
function load(count,topic,content=null){
 const row={story:{id:storyId},episode:{id:episodeId,story_id:storyId,is_free_published:false,is_locked:true,content},publishedEpisodeCount:count}
 const source=createSocialPromotionContentSource({rpc:async()=>({data:row,error:null})})
 return source.fresh({storyId,episodeId,topic,preview:true})
}
for(const count of [1,2,3,4,5])test(`Update accepts ${count} episodes`,async()=>assert.equal((await load(count,'update')).publishedEpisodeCount,count))
test('Solo still requires five episodes',async()=>assert.rejects(load(4,'solo'),/SOCIAL_FRESH_SOURCE_RESPONSE/))
test('Update rejects zero episodes',async()=>assert.rejects(load(0,'update'),/SOCIAL_FRESH_SOURCE_RESPONSE/))
test('Locked content remains rejected',async()=>assert.rejects(load(1,'update','private'),/SOCIAL_FRESH_PREVIEW_ISOLATION/))
