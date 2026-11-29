import {authorPlatformPayload,authorPublished} from './authorAutoPostPlatformPayload.service.js'
export function createAuthorFacebookPublisher({publishPage,publishPromotion}={}){
 if(typeof publishPage!=='function'||typeof publishPromotion!=='function')throw new TypeError('AUTHOR_AUTO_POST_FACEBOOK_DEPENDENCIES')
 return async ({target,post,token,check})=>{
  const payload=authorPlatformPayload('facebook',post)
  await check()
  const args={pageId:target.external_id,pageToken:token}
  const result=payload.photos.length<=1?await publishPage({...args,message:payload.caption,...(payload.photos.length?{photoUrl:payload.photos[0]}:{})}):await publishPromotion({...args,post:payload})
  return authorPublished(result)
 }
}
