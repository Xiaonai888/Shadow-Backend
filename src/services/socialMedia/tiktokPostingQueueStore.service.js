import {buildApprovedTikTokJob,validateClaimedTikTokJob,isTikTokJobId,isTikTokPublishId,safeTikTokCode,tikTokQueueError} from './tiktokPostingQueueModel.service.js'
const fail=code=>{throw tikTokQueueError(code)}
const states=new Set(['processing','awaiting_user','published','failed','needs_review','cancelled'])
export function createTikTokPostingQueueStore({db,clientKey,publicUrl,clock=Date.now}={}){
  if(typeof db?.rpc!=='function'||typeof clientKey!=='function'||typeof clock!=='function')throw TypeError('SOCIAL_TIKTOK_QUEUE_DEPENDENCIES')
  async function call(name,args={}){
    const key=clientKey()
    if(typeof key!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(key))fail('SOCIAL_TIKTOK_CONFIG_INVALID')
    let r
    try{r=await db.rpc(name,{p_client:key,...args})}catch{fail('SOCIAL_TIKTOK_QUEUE_DATABASE_FAILED')}
    if(!r||r.error||r.data===undefined)fail('SOCIAL_TIKTOK_QUEUE_DATABASE_FAILED')
    return r.data
  }
  const lease=job=>{
    if(!isTikTokJobId(job?.id)||!isTikTokJobId(job.lease_id))fail('SOCIAL_TIKTOK_QUEUE_CLAIM_INVALID')
    return {p_id:job.id,p_lease:job.lease_id}
  }
  return Object.freeze({
    async enqueue(input){
      const job=buildApprovedTikTokJob(input,{publicUrl,clock})
      const result=await call('social_tiktok_post_enqueue_v14',{p_job:job})
      if(!isTikTokJobId(result?.id)||typeof result.created!=='boolean')fail('SOCIAL_TIKTOK_QUEUE_RESPONSE_INVALID')
      return {id:result.id,created:result.created}
    },
    async claim(){
      const row=await call('social_tiktok_post_claim_v14')
      return row===null?null:validateClaimedTikTokJob(row,{publicUrl})
    },
    async finish(job,{state,publishId=null,providerStatus=null,errorCode=null,providerCode=null,logId=null,retrySeconds=null}={}){
      if(!states.has(state)||publishId!==null&&!isTikTokPublishId(publishId)||[providerStatus,errorCode,providerCode].some(v=>v!==null&&!safeTikTokCode(v))||logId!==null&&!isTikTokPublishId(logId)||retrySeconds!==null&&(!Number.isInteger(retrySeconds)||retrySeconds<15||retrySeconds>3600))fail('SOCIAL_TIKTOK_QUEUE_FINISH_INVALID')
      const pending=['processing','awaiting_user'].includes(state)
      if(pending&&(!publishId||retrySeconds===null)||!pending&&retrySeconds!==null||state==='published'&&!publishId||job.phase==='status'&&publishId!==job.publish_id||job.phase==='upload'&&['awaiting_user','published'].includes(state))fail('SOCIAL_TIKTOK_QUEUE_FINISH_INVALID')
      const ok=await call('social_tiktok_post_finish_v14',{...lease(job),p_state:state,p_publish:publishId,p_provider_status:providerStatus,p_error:errorCode,p_provider_code:providerCode,p_log_id:logId,p_retry_seconds:retrySeconds})
      if(ok!==true)fail('SOCIAL_TIKTOK_QUEUE_LEASE_LOST')
      return true
    }
  })
}
