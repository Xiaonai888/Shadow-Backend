import {buildEventSocialPost,EventSocialPublishError} from './socialEventPost.service.js'
const fail=(code,uncertain=false)=>{throw new EventSocialPublishError(code,{uncertain})}
const id=value=>typeof value==='string'&&/^\d{1,40}$/.test(value)
const uuid=value=>typeof value==='string'&&/^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(value)
export function createEventSocialPublisher({meta,threads,decryptToken,publicUrl,clock=Date.now}={}){
  if(![meta?.prepare,meta?.publish,threads?.prepare,threads?.publish,decryptToken,clock].every(fn=>typeof fn==='function'))throw new TypeError('EVENT_SOCIAL_PUBLISH_DEPENDENCIES')
  return Object.freeze({
    async advance({job,connection}={}){
      if(!job||!uuid(job.connection_id)||connection?.id!==job.connection_id||connection.owner_type!=='admin'||connection.owner_id!=='shadow'||connection.platform!==job.platform||connection.status!=='connected'||connection.assigned!==true||!id(connection.external_id)||typeof connection.token_ciphertext!=='string'||!connection.token_ciphertext)fail('EVENT_SOCIAL_CONNECTION_UNAVAILABLE')
      const now=clock(),expiry=connection.token_expires_at
      if(!Number.isFinite(now)||expiry===null&&job.platform!=='facebook'||expiry!==null&&(typeof expiry!=='string'||!Number.isFinite(Date.parse(expiry))||Date.parse(expiry)<=now))fail('EVENT_SOCIAL_CONNECTION_EXPIRED')
      const post=buildEventSocialPost(job,{publicUrl})
      const containerId=job.container_id??null
      if(containerId!==null&&(!id(containerId)||job.platform==='facebook'))fail('EVENT_SOCIAL_CONTAINER_INVALID')
      let token
      try{token=decryptToken(connection.token_ciphertext,{ownerType:'admin',ownerId:'shadow',platform:job.platform,externalId:connection.external_id})}catch{fail('EVENT_SOCIAL_TOKEN_UNAVAILABLE')}
      if(typeof token!=='string'||!token||token.length>16384||/\s/.test(token))fail('EVENT_SOCIAL_TOKEN_UNAVAILABLE')
      const publisher=job.platform==='threads'?threads:meta
      let result
      try{result=containerId===null?await publisher.prepare({accountId:connection.external_id,token,post}):await publisher.publish({accountId:connection.external_id,token,post,containerId})}catch(error){
        const code=typeof error?.code==='string'&&/^[A-Z][A-Z0-9_]{1,100}$/.test(error.code)&&!error.code.includes(token)?error.code:'EVENT_SOCIAL_PUBLISH_UNKNOWN'
        fail(code,error?.uncertain===true||code==='EVENT_SOCIAL_PUBLISH_UNKNOWN')
      }
      if(result?.state==='published'&&(containerId!==null||job.platform==='facebook')&&typeof result.postId==='string'&&/^\d{1,40}(?:_\d{1,40})?$/.test(result.postId))return {state:'published',postId:result.postId}
      if(job.platform!=='facebook'&&containerId===null&&result?.state==='container_created'&&id(result.containerId))return {state:'container_created',containerId:result.containerId}
      if(containerId!==null&&result?.state==='pending'&&result.containerId===containerId)return {state:'pending',containerId}
      fail('EVENT_SOCIAL_PUBLISH_RESULT_UNKNOWN',true)
    }
  })
}
