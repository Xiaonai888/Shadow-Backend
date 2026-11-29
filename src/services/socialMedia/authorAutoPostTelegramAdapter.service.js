import {createAuthorTelegramPublisher} from './authorAutoPostTelegramPublisher.service.js'
import {authorTelegramError} from './authorAutoPostTelegramTransport.service.js'
import {authorExternalId} from './authorAutoPostTokenVault.service.js'
import {autoPostId} from './authorAutoPostRpc.service.js'

export function createAuthorAutoPostTelegramAdapter({db,vault,request}={}){
 if(typeof db?.rpc!=='function'||typeof vault?.decrypt!=='function')throw new TypeError('AUTHOR_AUTO_POST_TELEGRAM_DEPENDENCIES')
 const publish=createAuthorTelegramPublisher({request})
 return async ({group,target,post}={})=>{
  let groupId,claimId,authorId,connectionId,token
  try{
   groupId=autoPostId(group.id);claimId=autoPostId(group.claim_id);authorId=autoPostId(group.author_id);connectionId=autoPostId(target.connection_id)
   if(target.platform!=='telegram'||!authorExternalId('telegram',target.external_id)||typeof target.connection_revision!=='string')throw new Error()
   token=vault.decrypt(target.token_ciphertext,{ownerType:'author',ownerId:authorId,platform:'telegram',externalId:target.external_id})
  }catch{throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_TARGET_INVALID')}
  const check=async()=>{
   let r
   try{r=await db.rpc('author_auto_post_dispatch_guard_v2',{p_group:groupId,p_claim:claimId,p_targets:[{platform:'telegram',connection_id:connectionId,connection_revision:target.connection_revision}]})}catch{throw authorTelegramError('AUTHOR_AUTO_POST_GUARD_FAILED')}
   if(r?.error||!Array.isArray(r?.data?.connection_ids)||!['ok','stale'].includes(r.data.state))throw authorTelegramError('AUTHOR_AUTO_POST_GUARD_FAILED')
   if(r.data.state!=='ok'||!r.data.connection_ids.includes(connectionId))throw authorTelegramError('AUTHOR_AUTO_POST_CONTEXT_CHANGED')
  }
  return publish({target,post,token,check})
 }
}
