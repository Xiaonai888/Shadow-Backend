import {isTikTokJobId,tikTokQueueError} from './tiktokPostingQueueModel.service.js'
const fail=code=>{throw tikTokQueueError(code)}
const languages=new Set(['km','en','zh','ja','ko'])
const fields='id,owner_type,owner_id,rule_id,rule_revision,connection_id,language,post_kind,source_topic,scheduled_at,caption_id,status,content_mode,social_media_job_items(position,story_id,episode_id)'
const scoped=q=>q.eq('owner_type','admin').eq('owner_id','shadow')
export function createTikTokSharedSourceStore(db){
  if(typeof db?.from!=='function')throw TypeError('SOCIAL_TIKTOK_SOURCE_DB_REQUIRED')
  async function one(q){let r;try{r=await q.maybeSingle()}catch{fail('SOCIAL_TIKTOK_SOURCE_DATABASE_FAILED')}if(!r||r.error||r.data===undefined)fail('SOCIAL_TIKTOK_SOURCE_DATABASE_FAILED');return r.data}
  function check(id,language){if(!isTikTokJobId(id)||!languages.has(language))fail('SOCIAL_TIKTOK_SOURCE_INVALID')}
  return Object.freeze({
    async promotion(id,language){
      check(id,language)
      const job=await one(scoped(db.from('social_media_jobs').select(fields)).eq('id',id).eq('language',language))
      if(!job||job.id!==id||job.owner_type!=='admin'||job.owner_id!=='shadow'||job.language!==language||job.content_mode!=='short'||!['queued','publishing','published'].includes(job.status)||!isTikTokJobId(job.rule_id)||!Array.isArray(job.social_media_job_items)||job.social_media_job_items.length<1||job.social_media_job_items.length>5)return null
      const rule=await one(scoped(db.from('social_promotion_rules').select('id,owner_type,owner_id,connection_id,enabled,language,source_topic,updated_at')).eq('id',job.rule_id))
      if(!rule||rule.owner_type!=='admin'||rule.owner_id!=='shadow'||rule.enabled!==true||rule.id!==job.rule_id||rule.connection_id!==job.connection_id||rule.language!==language||rule.source_topic!==job.source_topic||rule.updated_at!==job.rule_revision)return null
      return {job,rule,items:[...job.social_media_job_items].sort((a,b)=>a.position-b.position)}
    },
    async event(id,language){
      check(id,language)
      const event=await one(db.from('telegram_events').select('id,name,status,updated_at').eq('id',id))
      if(!event||event.id!==id||!['active','paused','completed'].includes(event.status))return null
      const content=await one(db.from('telegram_event_contents').select('event_id,language,enabled,message,image_key,image_url,button_label,button_url,updated_at').eq('event_id',id).eq('language',language))
      if(!content||content.event_id!==id||content.language!==language||content.enabled!==true)return null
      return {event,content}
    },
    async account(id,clientKey){
      if(!isTikTokJobId(id)||typeof clientKey!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(clientKey))fail('SOCIAL_TIKTOK_ACCOUNT_INVALID')
      const row=await one(db.from('social_tiktok_admin_connections').select('id,client_key,display_name,promotion_language,refresh_state,token_expires_at,refresh_expires_at').eq('id',id).eq('client_key',clientKey))
      return row&&row.id===id&&row.client_key===clientKey?row:null
    }
  })
}
