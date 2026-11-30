import { GROUP_TOPICS } from './captionLibraryV2.service.js'
import { isRecommendationEligible, matchesRecommendationTopic, selectRecommendationGroup } from './recommendationV2.service.js'
import { createPromotionSourceV2,promotionRotationForSeed,promotionSelectionReady } from './sourceV2.service.js'

const TOPICS=new Set([...GROUP_TOPICS,'solo'])
const SIZES=[100,25,10]
const RPC='telegram_promotion_v2_bounded_candidate_page'
const localDay=now=>new Date(now+25200000).toISOString().slice(0,10)
const safe=value=>String(value?.message??value??'UNKNOWN').replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi,'[redacted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,300)
const isTimeout=error=>error?.code==='57014'||/statement timeout|canceling statement due to statement timeout/i.test(safe(error))
function responseData(response,limit){
  if(response?.error)throw response.error
  const data=response?.data
  if(!data||!Number.isInteger(data.scanned)||data.scanned<0||data.scanned>limit||!Array.isArray(data.candidates)||data.candidates.length>data.scanned||!Array.isArray(data.history)||!Array.isArray(data.captions))throw new TypeError('Invalid bounded candidate response')
  return data
}
const mapHistory=h=>({language:h.language,storyId:h.story_id,status:h.status,sentAt:h.sent_at,updatedAt:h.updated_at})
const mapCaption=(h,now)=>({language:h.language,topic:h.topic,captionId:h.caption_id,status:h.status,sentAt:['ready','sending'].includes(h.status)?new Date(now).toISOString():h.sent_at||h.updated_at})
export function createPromotionBoundedSourceV2(db,{onError=()=>{},stage='main'}={}){
  if(!db?.rpc||!['main','retry','fallback'].includes(stage))throw new TypeError('Invalid bounded source dependencies')
  const legacy=createPromotionSourceV2(db)
  return {
    mangaPreview:legacy.mangaPreview,
    async candidates({language,topic,seed,similarTags=[],now=Date.now(),count=topic==='night'?3:5,maxPages=3,stage:mode=stage}){
      if(!['km','en'].includes(language)||!TOPICS.has(topic)||!Number.isFinite(now)||!Number.isInteger(count)||count<3||count>5||!Number.isInteger(maxPages)||maxPages<1||maxPages>10||!['main','retry','fallback'].includes(mode))throw new TypeError('Invalid bounded candidate request')
      const key=String(seed??localDay(now));if(!key||key.length>100)throw new TypeError('Invalid V2 seed')
      const rotation=promotionRotationForSeed(key,topic)
      const candidates=new Map(),history=new Map(),captions=new Map()
      let sizeIndex=mode==='fallback'?1:0,offset=0,pages=0,requests=0,timeouts=0,exhausted=false,selection=null
      while(pages<maxPages&&offset<1000){
        const remaining=1000-offset
        while(sizeIndex<SIZES.length&&SIZES[sizeIndex]>remaining)sizeIndex++
        if(sizeIndex===SIZES.length)break
        const limit=SIZES[sizeIndex]
        let data
        try{
          requests++
          data=responseData(await db.rpc(RPC,{p_language:language,p_topic:topic,p_seed:key,p_offset:offset,p_limit:limit}),limit)
        }catch(error){
          if(!isTimeout(error)||sizeIndex===SIZES.length-1)throw new Error(`Promotion V2 bounded source: ${safe(error)}`,{cause:error})
          timeouts++
          sizeIndex++
          try{onError({code:'TELEGRAM_PROMOTION_SOURCE_TIMEOUT_FALLBACK',language,topic,offset,previous_limit:limit,next_limit:SIZES[sizeIndex],message:safe(error)})}catch{}
          continue
        }
        pages++
        for(const c of data.candidates){if(isRecommendationEligible(c,{language,now})&&(topic==='solo'||matchesRecommendationTopic(c,topic,now,similarTags)))candidates.set(String(c.story.id),c)}
        for(const h of data.history){if(h.language===language&&h.story_id)history.set(String(h.story_id),mapHistory(h))}
        for(const h of data.captions){if(h.language===language&&h.caption_id)captions.set(h.caption_id,mapCaption(h,now))}
        offset+=data.scanned
        exhausted=data.scanned<limit
        if(topic!=='solo')selection=selectRecommendationGroup({candidates:[...candidates.values()],history:[...history.values()],language,topic,now,count,seed:key,similarTags,...rotation})
        if(exhausted||(topic!=='solo'&&promotionSelectionReady(selection,topic==='night'?3:count,rotation))||(topic==='solo'&&candidates.size>=30))break
      }
      return {candidates:[...candidates.values()],history:[...history.values()],captionHistory:[...captions.values()],selection,pages,exhausted,diagnostics:{requests,timeouts,scanned:offset,lastLimit:SIZES[Math.min(sizeIndex,SIZES.length-1)]}}
    }
  }
}
