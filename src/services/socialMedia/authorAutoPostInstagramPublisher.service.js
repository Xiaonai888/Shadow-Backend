import {authorPlatformPayload,authorContainerPublish} from './authorAutoPostPlatformPayload.service.js'
export function createAuthorInstagramPublisher({prepareMedia,prepare,carousel,publish,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 if(![prepareMedia,prepare,carousel,publish,wait].every(fn=>typeof fn==='function'))throw new TypeError('AUTHOR_AUTO_POST_INSTAGRAM_DEPENDENCIES')
 return async ({target,post,token,check})=>{
  const payload=authorPlatformPayload('instagram',post,{mediaRequired:true})
  const media=await prepareMedia({platform:'instagram',post:payload})
  await check()
  return authorContainerPublish({prepare,carousel,publish,args:{instagramId:target.external_id,userToken:token,post:media},check,wait})
 }
}
