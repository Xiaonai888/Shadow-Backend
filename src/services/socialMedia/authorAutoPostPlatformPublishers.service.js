import {createAuthorFacebookPublisher} from './authorAutoPostFacebookPublisher.service.js'
import {createAuthorInstagramPublisher} from './authorAutoPostInstagramPublisher.service.js'
import {createAuthorThreadsPublisher} from './authorAutoPostThreadsPublisher.service.js'
import {authorPublishError} from './authorAutoPostPlatformPayload.service.js'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function createAuthorAutoPostPlatformPublishers({db,decryptToken,facebook,instagram,threads}={}){
 if(typeof db?.rpc!=='function'||typeof decryptToken!=='function')throw new TypeError('AUTHOR_AUTO_POST_PLATFORM_DEPENDENCIES')
 const implementations={facebook:createAuthorFacebookPublisher(facebook),...(instagram?{instagram:createAuthorInstagramPublisher(instagram)}:{}),...(threads?{threads:createAuthorThreadsPublisher(threads)}:{})}
 const wrap=(platform,fn)=>async ({group,target,post}={})=>{
  if(!uuid.test(group?.id||'')||!uuid.test(group?.claim_id||'')||!uuid.test(group?.author_id||'')||!uuid.test(target?.connection_id||'')||target.platform!==platform||!/^\d{1,40}$/.test(target.external_id||'')||typeof target.connection_revision!=='string'||typeof target.token_ciphertext!=='string')throw authorPublishError('AUTHOR_AUTO_POST_TARGET_INVALID')
  let token
  try{token=decryptToken(target.token_ciphertext,{ownerType:'author',ownerId:group.author_id,platform,externalId:target.external_id})}catch{throw authorPublishError('AUTHOR_AUTO_POST_TOKEN_UNAVAILABLE')}
  if(typeof token!=='string'||!token||token.length>16384||/\s/.test(token))throw authorPublishError('AUTHOR_AUTO_POST_TOKEN_UNAVAILABLE')
  const check=async()=>{
   const {data,error}=await db.rpc('author_auto_post_dispatch_guard_v2',{p_group:group.id,p_claim:group.claim_id,p_targets:[{platform,connection_id:target.connection_id,connection_revision:target.connection_revision}]})
   if(error||!['ok','stale'].includes(data?.state)||!Array.isArray(data.connection_ids))throw authorPublishError('AUTHOR_AUTO_POST_GUARD_FAILED')
   if(data.state!=='ok'||!data.connection_ids.includes(target.connection_id))throw authorPublishError('AUTHOR_AUTO_POST_CONTEXT_CHANGED')
  }
  return fn({target,post,token,check})
 }
 return Object.fromEntries(Object.entries(implementations).map(([platform,fn])=>[platform,wrap(platform,fn)]))
}
