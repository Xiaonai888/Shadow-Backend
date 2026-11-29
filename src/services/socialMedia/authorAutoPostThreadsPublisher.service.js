import {authorPlatformPayload,authorContainerPublish} from './authorAutoPostPlatformPayload.service.js'
export function createAuthorThreadsPublisher({prepareMedia,publisher,request,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 if(![prepareMedia,publisher?.prepare,publisher?.carousel,publisher?.publish,request,wait].every(fn=>typeof fn==='function'))throw new TypeError('AUTHOR_AUTO_POST_THREADS_DEPENDENCIES')
 return async ({target,post,token,check})=>{
  const payload=authorPlatformPayload('threads',post)
  const args={threadsId:target.external_id,userToken:token}
  if(!payload.photos.length){
   const prepare=async()=>{
    const r=await request({path:`${target.external_id}/threads`,method:'POST',token,params:{media_type:'TEXT',text:payload.caption}})
    return {state:'container_created',containerId:r?.id}
   }
   await check()
   return authorContainerPublish({prepare,carousel:publisher.carousel,publish:publisher.publish,args,check,wait})
  }
  const media=await prepareMedia({platform:'threads',post:payload})
  await check()
  return authorContainerPublish({prepare:publisher.prepare,carousel:publisher.carousel,publish:publisher.publish,args:{...args,post:media},check,wait})
 }
}
