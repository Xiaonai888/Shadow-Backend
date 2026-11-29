import {adaptTikTokPromotionPost,adaptTikTokEventPost} from './tiktokSharedPostAdapter.service.js'
import {isTikTokJobId,validTikTokJobDate,tikTokQueueError} from './tiktokPostingQueueModel.service.js'
const fail=code=>{throw tikTokQueueError(code)}
export async function createTikTokSharedPromotionLoader({db,clock=Date.now}={}){
  const [smart,bridge,status,adapter,source,loader]=await Promise.all([import('../smartContent/contentSource.service.js'),import('../smartContent/socialPostContentBridge.service.js'),import('../telegramPromotion/statusSourceV2.service.js'),import('./platformPostAdapter.service.js'),import('./socialPromotionContentSource.service.js'),import('./socialPromotionPostLoader.service.js')])
  return loader.createSocialPromotionPostLoader({freshSource:source.createSocialPromotionContentSource(db),sharedSource:smart.createSmartContentSource(db),postContent:bridge.sharedSocialPostContent,adaptPost:adapter.adaptSocialPromotionPost,statusSource:status.createPromotionStatusSourceV2(db),clock})
}
export function createTikTokSharedContent({store,loadPromotionPost,publicUrl,clock=Date.now}={}){
  if(![store?.promotion,store?.event,loadPromotionPost,clock].every(f=>typeof f==='function'))throw TypeError('SOCIAL_TIKTOK_SOURCE_DEPENDENCIES')
  async function load({source,sourceId,language}={}){
    if(!isTikTokJobId(sourceId)||!['km','en','zh','ja','ko'].includes(language)||!['event','promotion'].includes(source))fail('SOCIAL_TIKTOK_SOURCE_INVALID')
    if(source==='promotion'){
      const ctx=await store.promotion(sourceId,language)
      if(!ctx)return null
      const {job,rule,items}=ctx
      if(!validTikTokJobDate(job.rule_revision)||!validTikTokJobDate(job.scheduled_at)||Date.parse(job.scheduled_at)>clock())return null
      const post=await loadPromotionPost({job,rule,items,platform:'facebook'})
      if(!post||post.language!==language||post.captionId!== (job.caption_id??null)&&!(post.captionId==null&&job.caption_id==null)||!Array.isArray(post.storyIds)||!Array.isArray(post.episodeIds)||post.storyIds.length!==items.length||post.episodeIds.length!==items.length||items.some((i,n)=>i.story_id!==post.storyIds[n]||i.episode_id!==post.episodeIds[n]))return null
      return {sourceRevision:job.rule_revision,content:adaptTikTokPromotionPost({post,publicUrl}),scheduledAt:job.scheduled_at}
    }
    const row=await store.event(sourceId,language)
    if(!row)return null
    if(!validTikTokJobDate(row.event.updated_at)||!validTikTokJobDate(row.content.updated_at))fail('SOCIAL_TIKTOK_SOURCE_REVISION_INVALID')
    const sourceRevision=Date.parse(row.event.updated_at)>=Date.parse(row.content.updated_at)?row.event.updated_at:row.content.updated_at
    return {sourceRevision,content:adaptTikTokEventPost({...row,publicUrl}),scheduledAt:null}
  }
  return Object.freeze({load,loadFreshContent:job=>load({source:job.source,sourceId:job.source_id,language:job.language})})
}
