const limits={facebook:60000,instagram:2200,threads:500}
const pattern=/^[0-9]{1,40}(?:_[0-9]{1,40})?$/
export function authorPublishError(code){return Object.assign(new Error(code),{code,definite:true})}
export function authorPublished(result){
 const postId=result?.postId
 if(typeof postId!=='string'||!pattern.test(postId))throw Object.assign(new Error('AUTHOR_AUTO_POST_PROVIDER_ID_UNKNOWN'),{code:'AUTHOR_AUTO_POST_PROVIDER_ID_UNKNOWN'})
 return {state:'published',postId}
}
export function authorPlatformPayload(platform,post,{mediaRequired=false}={}){
 if(!Object.hasOwn(limits,platform)||!post||typeof post.caption!=='string'||!post.caption.trim()||!Array.isArray(post.photos))throw authorPublishError('AUTHOR_AUTO_POST_PAYLOAD_INVALID')
 const caption=post.caption
 const photos=post.photos.map(value=>{
  try{const u=new URL(value);if(typeof value!=='string'||value.length>4096||u.protocol!=='https:'||u.username||u.password||u.port||u.hash)throw new Error();return u.href}catch{throw authorPublishError('AUTHOR_AUTO_POST_MEDIA_INVALID')}
 })
 if(new Set(photos).size!==photos.length)throw authorPublishError('AUTHOR_AUTO_POST_MEDIA_DUPLICATE')
 if(mediaRequired&&!photos.length)throw authorPublishError('AUTHOR_AUTO_POST_PLATFORM_REQUIRES_MEDIA')
 if(photos.length===2||photos.length>5)throw authorPublishError('AUTHOR_AUTO_POST_PLATFORM_MEDIA_LIMIT')
 const limit=platform==='facebook'&&photos.length>1?2200:limits[platform]
 if((platform==='threads'||platform==='facebook'&&photos.length<=1?[...caption].length:caption.length)>limit)throw authorPublishError('AUTHOR_AUTO_POST_PLATFORM_CAPTION_LIMIT')
 return {platform,caption,photos,mediaType:photos.length>1?'carousel':photos.length===1?'photo':'text'}
}
export async function authorContainerPublish({prepare,carousel,publish,args,check,wait}){
 let prepared=await prepare(args)
 if(prepared?.state==='children_created'){
  const childIds=prepared.childIds
  for(let i=0;i<3;i++){
   await check()
   prepared=await carousel({...args,childIds})
   if(prepared?.state!=='pending')break
   if(i<2)await wait(10000)
  }
 }
 if(prepared?.state!=='container_created'||typeof prepared.containerId!=='string'||!/^\d{1,40}$/.test(prepared.containerId))throw authorPublishError('AUTHOR_AUTO_POST_CONTAINER_NOT_READY')
 for(let i=0;i<3;i++){
  await check()
  const outcome=await publish({...args,containerId:prepared.containerId})
  if(outcome?.state==='published')return authorPublished(outcome)
  if(outcome?.state!=='pending')throw Object.assign(new Error('AUTHOR_AUTO_POST_OUTCOME_UNKNOWN'),{code:'AUTHOR_AUTO_POST_OUTCOME_UNKNOWN'})
  if(i<2)await wait(10000)
 }
 throw authorPublishError('AUTHOR_AUTO_POST_CONTAINER_NOT_READY')
}
