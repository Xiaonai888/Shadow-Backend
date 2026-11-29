import {buildTikTokDraftMedia,tikTokDraftDigest} from './tiktokPostingMedia.service.js'
import {isTikTokPublishId,safeTikTokCode,tikTokPollDelay,tikTokQueueError} from './tiktokPostingQueueModel.service.js'
const knownStates=new Set(['processing','awaiting_user','published','failed'])
const fail=code=>{throw tikTokQueueError(code)}
export function createTikTokPostingQueueWorker({store,publisher,loadCredentials,loadFreshContent,publicUrl,enabled=()=>false,clock=Date.now,onError=()=>{}}={}){
  if(![store?.claim,store?.finish,publisher?.upload,publisher?.status,loadCredentials,loadFreshContent,enabled,clock,onError].every(v=>typeof v==='function'))throw TypeError('SOCIAL_TIKTOK_WORKER_DEPENDENCIES')
  let running=false
  const report=code=>{try{onError({code})}catch{}}
  return Object.freeze({async run(){
    if(!enabled())return {state:'disabled'}
    if(running)return {state:'busy'}
    running=true
    try{
      const job=await store.claim()
      if(!job)return {state:'idle'}
      let result,attempted=false
      const publishId=job.publish_id??null
      const finish=async outcome=>{
        await store.finish(job,outcome)
        return {state:outcome.state,jobId:job.id}
      }
      try{
        if(!enabled())fail('SOCIAL_TIKTOK_WORKER_DISABLED')
        if(Date.parse(job.lease_until)<=clock()+20000)fail('SOCIAL_TIKTOK_QUEUE_LEASE_LOST')
        if(Date.parse(job.expires_at)<=clock())fail('SOCIAL_TIKTOK_JOB_EXPIRED')
        const credentials=await loadCredentials(job)
        if(!credentials)fail('SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE')
        if(job.phase==='upload'){
          if(clock()-Date.parse(job.approved_at)>15*60000)fail('SOCIAL_TIKTOK_APPROVAL_EXPIRED')
          const fresh=await loadFreshContent(job)
          if(!fresh||fresh.sourceRevision!==job.source_revision)fail('SOCIAL_TIKTOK_CONTENT_CHANGED')
          const content=buildTikTokDraftMedia(fresh.content,{publicUrl})
          if(tikTokDraftDigest(job.account_id,content)!==job.approved_digest)fail('SOCIAL_TIKTOK_CONTENT_CHANGED')
          if(!enabled()||Date.parse(job.lease_until)<=clock()+20000)fail('SOCIAL_TIKTOK_QUEUE_LEASE_LOST')
          if(clock()-Date.parse(job.approved_at)>15*60000||Date.parse(job.expires_at)<=clock())fail('SOCIAL_TIKTOK_APPROVAL_EXPIRED')
          attempted=true
          result=await publisher.upload({accountId:job.account_id,credentials,content,approvedDigest:job.approved_digest})
          if(result?.state!=='processing'||!isTikTokPublishId(result.publishId))fail('SOCIAL_TIKTOK_PUBLISH_ID_UNKNOWN')
        }else{
          if(!enabled()||Date.parse(job.lease_until)<=clock()+20000)fail('SOCIAL_TIKTOK_QUEUE_LEASE_LOST')
          result=await publisher.status({credentials,publishId})
          if(!knownStates.has(result?.state)||result.publishId!==publishId)fail('SOCIAL_TIKTOK_STATUS_UNKNOWN')
        }
      }catch(e){
        const code=safeTikTokCode(e?.code)||'SOCIAL_TIKTOK_WORKER_FAILED'
        const details={publishId,providerCode:safeTikTokCode(e?.providerCode),logId:isTikTokPublishId(e?.logId)?e.logId:null,errorCode:code}
        if(job.phase==='status'){
          const expired=Date.parse(job.expires_at)<=clock()||job.poll_attempts>=240
          return await finish({...details,state:expired?'needs_review':job.status,retrySeconds:expired?null:tikTokPollDelay(job.status,job.poll_attempts)})
        }
        const state=e?.uncertain===true||attempted&&!(code==='SOCIAL_TIKTOK_POST_REJECTED'&&e?.uncertain===false)?'needs_review':['SOCIAL_TIKTOK_CONTENT_CHANGED','SOCIAL_TIKTOK_APPROVAL_EXPIRED','SOCIAL_TIKTOK_JOB_EXPIRED','SOCIAL_TIKTOK_ACCOUNT_UNAVAILABLE','SOCIAL_TIKTOK_WORKER_DISABLED','SOCIAL_TIKTOK_QUEUE_LEASE_LOST'].includes(code)?'cancelled':'failed'
        return await finish({...details,state})
      }
      const pending=['processing','awaiting_user'].includes(result.state)
      if(pending&&job.phase==='status'&&(job.poll_attempts>=240||Date.parse(job.expires_at)<=clock()))return await finish({state:'needs_review',publishId:result.publishId,providerStatus:safeTikTokCode(result.providerStatus),errorCode:'SOCIAL_TIKTOK_STATUS_WINDOW_EXPIRED'})
      return await finish({state:result.state,publishId:result.publishId,providerStatus:safeTikTokCode(result.providerStatus),errorCode:result.state==='failed'?safeTikTokCode(result.errorCode)||'SOCIAL_TIKTOK_PROVIDER_FAILED':null,logId:isTikTokPublishId(result.logId)?result.logId:null,retrySeconds:pending?tikTokPollDelay(result.state,job.poll_attempts):null})
    }catch(e){report(safeTikTokCode(e?.code)||'SOCIAL_TIKTOK_QUEUE_WORKER_FAILED');throw e}finally{running=false}
  }})
}
