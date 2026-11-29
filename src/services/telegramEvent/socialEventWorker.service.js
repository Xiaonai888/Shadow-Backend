import {EventSocialPublishError} from './socialEventPost.service.js'
export function createEventSocialWorker({queue,publisher,enabled=()=>false,onError=()=>{}}={}){
  if(![queue?.claim,queue?.finish,publisher?.advance,enabled,onError].every(fn=>typeof fn==='function'))throw new TypeError('EVENT_SOCIAL_WORKER_DEPENDENCIES')
  const report=(code,job)=>{try{onError({code,job_id:job?.id??null,platform:job?.platform??null,language:job?.language??null,message:code})}catch{}}
  async function finish(job,outcome,options){
    try{if(await queue.finish(job,outcome,options))return {state:outcome,id:job.id}}catch{report('EVENT_SOCIAL_FINISH_FAILED',job);throw new Error('EVENT_SOCIAL_FINISH_FAILED')}
    report('EVENT_SOCIAL_LEASE_LOST',job);return {state:'uncertain',id:job.id}
  }
  return Object.freeze({async run(){
    if(!enabled())return {state:'disabled'}
    const item=await queue.claim()
    if(!item)return {state:'idle'}
    const {job,connection}=item
    let result
    try{result=await publisher.advance({job,connection})}catch(error){
      const known=error instanceof EventSocialPublishError&&/^[A-Z][A-Z0-9_]{1,100}$/.test(error.code||'')
      const errorCode=known?error.code:'EVENT_SOCIAL_PUBLISH_UNKNOWN'
      report(errorCode,job)
      return finish(job,!known||error.uncertain?'uncertain':'failed',{errorCode})
    }
    if(result?.state==='published'&&typeof result.postId==='string'&&/^\d{1,40}(?:_\d{1,40})?$/.test(result.postId))return finish(job,'sent',{externalPostId:result.postId})
    if(['container_created','pending'].includes(result?.state)&&typeof result.containerId==='string'&&/^\d{1,40}$/.test(result.containerId))return finish(job,result.state,{containerId:result.containerId})
    report('EVENT_SOCIAL_PUBLISH_RESULT_UNKNOWN',job)
    return finish(job,'uncertain',{errorCode:'EVENT_SOCIAL_PUBLISH_RESULT_UNKNOWN'})
  }})
}
