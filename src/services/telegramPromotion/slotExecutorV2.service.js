import { planOptionalSlotV2 } from './scheduleV2.service.js'
import { buildGroupPromotionMessage } from './groupMessageV2.service.js'
import { storyTags } from './captionLibraryV2.service.js'
import { isRecommendationEligible,matchesRecommendationTopic,selectRecommendationGroup } from './recommendationV2.service.js'
import { selectSoloV2 } from './optionalV2.service.js'
import { promotionRotationForSeed } from './sourceV2.service.js'

const safe=value=>String(value?.message??value??'UNKNOWN').replace(/\b\d+(?::|%3a)[A-Za-z0-9_-]+/gi,'[redacted]').replace(/Bearer\s+\S+/gi,'Bearer [redacted]').slice(0,300)
const retry=reason=>({state:'retry',reason})
function cover(c){try{if(!c?.story?.cover_url)return null;const u=new URL(c.story.cover_url,'https://www.shadowerabook.site');return u.protocol==='https:'&&!u.username&&!u.password?u.href:null}catch{return null}}
function uniqueCovers(candidates){const seen=new Set();return candidates.filter(c=>{const url=cover(c);if(!url||seen.has(url))return false;seen.add(url);return true})}
export function recoveryPlansV2(plan,stage,night){
  if(!['main','retry','fallback'].includes(stage))throw new TypeError('Invalid recovery stage')
  const plans=[...plan.plans]
  if(night||stage==='main'||!plans.length)return plans
  const extra=stage==='retry'?['completed']:['hidden','completed']
  for(const topic of extra)if(!plans.some(p=>p.topic===topic))plans.push({topic,postType:'group',count:3})
  return stage==='fallback'?plans.sort((a,b)=>Number(!extra.includes(a.topic))-Number(!extra.includes(b.topic))).slice(0,3):plans.slice(0,3)
}
export function createPromotionSlotExecutorV2({db,source,storySource,queue,messageBuilder,onError=()=>{},clock=Date.now}){
  if(!db?.rpc||!source?.candidates||!storySource?.load||!queue?.enqueueOptional||!messageBuilder?.build)throw new TypeError('Missing slot executor dependencies')
  const report=(settings,slot,topic,error)=>{try{onError({code:'TELEGRAM_PROMOTION_SLOT_TOPIC_FAILED',language:settings.language,slot_key:slot.slotKey,topic,message:safe(error)})}catch{}}
  return async function execute({settings,slot,stage='main',now=clock()}){
    const language=settings?.language
    if(!settings?.enabled||!['km','en'].includes(language))return {state:'skipped',reason:'CHANNEL_DISABLED'}
    if(!slot||!Number.isFinite(now)||slot.dueAt>now||slot.expiresAt<=now)return retry('SLOT_NOT_ACTIVE')
    const response=await db.rpc('telegram_promotion_v2_slot_context',{p_language:language,p_slot:slot.slotKey})
    if(response?.error)throw new Error(`Slot context: ${safe(response.error)}`)
    const stats=response?.data
    if(!stats||!Number.isSafeInteger(stats.updateCount)||!Number.isSafeInteger(stats.daytimeCount)||!Array.isArray(stats.recentTopics))throw new TypeError('Invalid slot context')
    const similarTags=storyTags({main_genre:stats.similarStory?.main_genre,tags:stats.similarStory?.tags})
    const plan=planOptionalSlotV2({slot,language,stats:{...stats,similarTags}})
    if(plan.existingId)return {state:'queued',reason:'EXISTING_QUEUE'}
    if(!plan.plans.length)return {state:'skipped',reason:'DAILY_PROMOTION_BUDGET'}
    const plans=recoveryPlansV2(plan,stage,slot.kind==='night')
    const reasons=[]
    for(const p of plans){
      if(clock()>=slot.expiresAt)return retry('SLOT_EXPIRED_DURING_PREPARATION')
      const seed=`${slot.slotKey}:${p.topic}`
      const rotation=promotionRotationForSeed(seed,p.topic)
      try{
        const data=await source.candidates({language,topic:p.topic,seed,similarTags,now:clock(),count:p.count,maxPages:stage==='fallback'?5:3,stage})
        const candidates=data.candidates.filter(c=>cover(c)&&(p.topic!=='similar'||c.story.id!==stats.similarStory?.id))
        const current=clock()
        const selected=selectRecommendationGroup({candidates:uniqueCovers(candidates),language,topic:p.topic,history:data.history,now:current,count:p.count,seed,similarTags,...rotation})
        if(p.postType==='group'&&selected.stories.length>=3){
          const message=buildGroupPromotionMessage({candidates:selected.stories,topic:p.topic,language,history:data.captionHistory,now:current,seed,similarTags})
          if(message&&new Set(message.media.map(m=>m.media)).size===message.media.length){
            if(clock()>=slot.expiresAt)return retry('SLOT_EXPIRED_DURING_PREPARATION')
            const id=await queue.enqueueOptional({language,slot,postType:'group',topic:p.topic,captionId:message.captionId,candidates:selected.stories,message,cooldownDays:selected.cooldownDays})
            if(id)return {state:'queued',reason:null}
            reasons.push(`${p.topic}:QUEUE_REJECTED`)
          }else reasons.push(`${p.topic}:CAPTION_OR_MEDIA_UNAVAILABLE`)
        }else if(p.postType==='group')reasons.push(`${p.topic}:INSUFFICIENT_ELIGIBLE_STORIES`)
        if(p.topic==='night')continue
        const solos=selectSoloV2({candidates,history:data.history,language,topic:p.topic,now:clock(),similarTags,excludeId:p.topic==='similar'?stats.similarStory?.id:null,preferredType:rotation.preferredType})
        for(const c of solos.slice(0,2)){
          if(clock()>=slot.expiresAt)return retry('SLOT_EXPIRED_DURING_PREPARATION')
          const loaded=await storySource.load(c.story.id,c.episode.id)
          if(!loaded?.story||!loaded?.episode)continue
          const fresh={...c,story:{...c.story,...loaded.story},episode:{...loaded.episode,first_published_at:loaded.episode.first_published_at||loaded.episode.published_at}}
          const at=clock()
          if(!isRecommendationEligible(fresh,{language,now:at})||!matchesRecommendationTopic(fresh,p.topic,at,similarTags)||!cover(fresh))continue
          const message=await messageBuilder.build({...fresh,language,postType:'solo',topic:p.topic,links:settings.links})
          if(!message)continue
          if(clock()>=slot.expiresAt)return retry('SLOT_EXPIRED_DURING_PREPARATION')
          const id=await queue.enqueueOptional({language,slot,postType:'solo',topic:p.topic,candidates:[fresh],message,cooldownDays:14})
          if(id)return {state:'queued',reason:null}
          reasons.push(`${p.topic}:SOLO_QUEUE_REJECTED`)
        }
        if(!solos.length)reasons.push(`${p.topic}:NO_SOLO_CANDIDATE`)
      }catch(error){report(settings,slot,p.topic,error);reasons.push(`${p.topic}:${safe(error)}`)}
    }
    return retry(reasons.join(' | ').slice(0,500)||'NO_QUEUE_CREATED')
  }
}
