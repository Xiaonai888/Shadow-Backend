import {EventSocialPublishError} from './socialEventPost.service.js'
const id=value=>typeof value==='string'&&/^\d{1,40}$/.test(value)
const fail=(code,uncertain=false)=>{throw new EventSocialPublishError(code,{uncertain})}
export function createEventThreadsPublisher({requestThreadsGraph,publishThreadsContainer}={}){
  if(typeof requestThreadsGraph!=='function'||typeof publishThreadsContainer!=='function')throw new TypeError('EVENT_SOCIAL_THREADS_DEPENDENCIES')
  return Object.freeze({
    async prepare({accountId,token,post}){
      if(!id(accountId)||post?.platform!=='threads')fail('EVENT_SOCIAL_THREADS_TARGET_INVALID')
      const params=post.imageUrl?{media_type:'IMAGE',image_url:post.imageUrl,...(post.caption?{text:post.caption}:{})}:{media_type:'TEXT',text:post.caption}
      const result=await requestThreadsGraph({path:`${accountId}/threads`,token,method:'POST',params,publishing:false})
      if(!id(result?.id))fail('EVENT_SOCIAL_THREADS_CONTAINER_UNKNOWN',true)
      return {state:'container_created',containerId:result.id}
    },
    async publish({accountId,token,post,containerId}){
      if(post?.platform!=='threads'||!id(accountId)||!id(containerId))fail('EVENT_SOCIAL_THREADS_CONTAINER_INVALID')
      return publishThreadsContainer({threadsId:accountId,userToken:token,containerId})
    }
  })
}
