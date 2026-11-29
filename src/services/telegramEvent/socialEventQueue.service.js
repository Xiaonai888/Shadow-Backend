const uuid=value=>typeof value==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value)
const code=value=>typeof value==='string'&&/^[A-Z][A-Z0-9_]{1,100}$/.test(value)
const numeric=value=>typeof value==='string'&&/^\d{1,40}$/.test(value)
const postId=value=>typeof value==='string'&&/^\d{1,40}(?:_\d{1,40})?$/.test(value)
export function createEventSocialQueue(db){
  if(typeof db?.rpc!=='function')throw new TypeError('EVENT_SOCIAL_QUEUE_DEPENDENCIES')
  async function call(method,args={}){
    let response
    try{response=await db.rpc(method,args)}catch{throw new Error('EVENT_SOCIAL_QUEUE_UNAVAILABLE')}
    if(!response||response.error||response.data===undefined)throw new Error('EVENT_SOCIAL_QUEUE_UNAVAILABLE')
    return response.data
  }
  return Object.freeze({
    async prepare(){const n=await call('telegram_event_social_cleanup_v6');if(!Number.isSafeInteger(n)||n<0)throw new Error('EVENT_SOCIAL_QUEUE_RESULT_INVALID');return n},
    async claim(){const item=await call('telegram_event_social_claim_v6');if(item===null)return null;if(!uuid(item?.job?.id)||!uuid(item.job.lease_id)||item.connection?.id!==item.job.connection_id)throw new Error('EVENT_SOCIAL_QUEUE_RESULT_INVALID');return item},
    async finish(job,outcome,{containerId=null,externalPostId=null,errorCode=null}={}){
      if(!uuid(job?.id)||!uuid(job.lease_id)||!['container_created','pending','sent','failed','uncertain'].includes(outcome)||(['container_created','pending'].includes(outcome)?!numeric(containerId)||externalPostId!==null||errorCode!==null:outcome==='sent'?!postId(externalPostId)||containerId!==null||errorCode!==null:!code(errorCode)||containerId!==null||externalPostId!==null))throw new Error('EVENT_SOCIAL_QUEUE_FINISH_INVALID')
      const result=await call('telegram_event_social_finish_v6',{p_id:job.id,p_lease:job.lease_id,p_outcome:outcome,p_container:containerId,p_post:externalPostId,p_code:errorCode})
      if(typeof result!=='boolean')throw new Error('EVENT_SOCIAL_QUEUE_RESULT_INVALID');return result
    },
    async nextDue(){const due=await call('telegram_event_social_next_due_v6');if(due!==null&&(typeof due!=='string'||!Number.isFinite(Date.parse(due))))throw new Error('EVENT_SOCIAL_QUEUE_RESULT_INVALID');return due}
  })
}
