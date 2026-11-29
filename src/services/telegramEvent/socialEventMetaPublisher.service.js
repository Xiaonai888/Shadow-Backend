import {EventSocialPublishError} from './socialEventPost.service.js'
const id=value=>typeof value==='string'&&/^\d{1,40}$/.test(value)
const fail=(code,uncertain=false)=>{throw new EventSocialPublishError(code,{uncertain})}
export function createEventMetaPublisher({requestMetaGraph,publishInstagramContainer}={}){
  if(typeof requestMetaGraph!=='function'||typeof publishInstagramContainer!=='function')throw new TypeError('EVENT_SOCIAL_META_DEPENDENCIES')
  return Object.freeze({
    async prepare({accountId,token,post}){
      if(!id(accountId)||!['facebook','instagram'].includes(post?.platform))fail('EVENT_SOCIAL_META_TARGET_INVALID')
      if(post.platform==='facebook'){
        const photo=Boolean(post.imageUrl)
        const params=photo?{url:post.imageUrl,published:'true',...(post.caption?{caption:post.caption}:{})}:{message:post.caption,published:'true'}
        const result=await requestMetaGraph({path:`${accountId}/${photo?'photos':'feed'}`,token,method:'POST',params})
        const postId=photo?result?.post_id:result?.id
        if(typeof postId!=='string'||!/^\d{1,40}(?:_\d{1,40})?$/.test(postId))fail('EVENT_SOCIAL_FB_POST_ID_UNKNOWN',true)
        return {state:'published',postId}
      }
      if(!post.imageUrl)fail('EVENT_SOCIAL_IG_IMAGE_REQUIRED')
      const data=await requestMetaGraph({path:`${accountId}/media`,token,method:'POST',params:{image_url:post.imageUrl,...(post.caption?{caption:post.caption}:{})}})
      if(!id(data?.id))fail('EVENT_SOCIAL_IG_CONTAINER_UNKNOWN',true)
      return {state:'container_created',containerId:data.id}
    },
    async publish({accountId,token,post,containerId}){
      if(post?.platform!=='instagram'||!id(accountId)||!id(containerId))fail('EVENT_SOCIAL_IG_CONTAINER_INVALID')
      return publishInstagramContainer({instagramId:accountId,userToken:token,containerId})
    }
  })
}
