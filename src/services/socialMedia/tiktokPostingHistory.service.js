import {TIKTOK_JOB_STATES,isTikTokJobId,isTikTokPublishId,safeTikTokCode,validTikTokJobDate,tikTokQueueError} from './tiktokPostingQueueModel.service.js'
const fail=code=>{throw tikTokQueueError(code)}
export function createTikTokPostingHistory({db,clientKey}={}){
  if(typeof db?.rpc!=='function'||typeof clientKey!=='function')throw TypeError('SOCIAL_TIKTOK_HISTORY_DEPENDENCIES')
  return Object.freeze({async list({source='all',language='all',status='all',days=7,page=1}={}){
    if(!['all','event','promotion'].includes(source)||!['all','km','en','zh','ja','ko'].includes(language)||!['all',...TIKTOK_JOB_STATES].includes(status)||![1,7,30].includes(days)||!Number.isInteger(page)||page<1||page>1000)fail('SOCIAL_TIKTOK_HISTORY_FILTER_INVALID')
    const key=clientKey()
    if(typeof key!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(key))fail('SOCIAL_TIKTOK_CONFIG_INVALID')
    let r
    try{r=await db.rpc('social_tiktok_post_history_v14',{p_client:key,p_source:source,p_language:language,p_status:status,p_days:days,p_page:page})}catch{fail('SOCIAL_TIKTOK_HISTORY_DATABASE_FAILED')}
    const data=r?.data
    if(r?.error||!Array.isArray(data)||data.length>11)fail('SOCIAL_TIKTOK_HISTORY_DATABASE_FAILED')
    const items=data.slice(0,10).map(row=>{
      if(!isTikTokJobId(row?.id)||!isTikTokJobId(row.source_id)||!['event','promotion'].includes(row.source)||!['km','en','zh','ja','ko'].includes(row.language)||!TIKTOK_JOB_STATES.includes(row.status)||!validTikTokJobDate(row.created_at)||!validTikTokJobDate(row.updated_at)||row.publish_id!==null&&!isTikTokPublishId(row.publish_id))fail('SOCIAL_TIKTOK_HISTORY_RESPONSE_INVALID')
      return {id:row.id,platform:'tiktok',source:row.source,source_id:row.source_id,language:row.language,status:row.status,account_name:typeof row.account_name==='string'?row.account_name.slice(0,300):null,publish_id:row.publish_id,provider_status:safeTikTokCode(row.provider_status),error_code:safeTikTokCode(row.error_code),provider_code:safeTikTokCode(row.provider_code),log_id:isTikTokPublishId(row.log_id)?row.log_id:null,created_at:row.created_at,updated_at:row.updated_at}
    })
    return {items,page,hasMore:data.length>10,pageSize:10,autoPostAvailable:false}
  }})
}
