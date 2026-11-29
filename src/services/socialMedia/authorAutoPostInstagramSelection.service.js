import {createAuthorAutoPostRpc,autoPostError,autoPostId} from './authorAutoPostRpc.service.js'
import {authorConnectionContext} from './authorAutoPostConnections.service.js'
import {authorExternalId} from './authorAutoPostTokenVault.service.js'
export function createAuthorInstagramSelection({db,vault}={}){
 const rpc=createAuthorAutoPostRpc(db)
 if(typeof vault?.encrypt!=='function')throw new TypeError('AUTHOR_AUTO_POST_IG_VAULT_REQUIRED')
 return {async stage(context,accounts,token,expiresAt){
  const c=authorConnectionContext(context)
  if(!Array.isArray(accounts)||accounts.length<1||accounts.length>100||new Set(accounts.map(a=>a?.externalId)).size!==accounts.length||typeof token!=='string'||!token||token.length>16384||!Number.isFinite(Date.parse(expiresAt)))throw autoPostError('IG_SELECTION_INVALID')
  const candidates=accounts.map(a=>{
   if(!authorExternalId('instagram',a.externalId)||typeof a.displayName!=='string'||!a.displayName.trim()||a.displayName.length>300)throw autoPostError('IG_SELECTION_INVALID')
   const cipher=vault.encrypt(token,{ownerType:'author',ownerId:c.authorId,platform:'instagram',externalId:a.externalId})
   if(typeof cipher!=='string'||!/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(cipher))throw autoPostError('VAULT_UNAVAILABLE',503)
   return {external_id:a.externalId,display_name:a.displayName,token_ciphertext:cipher}
  })
  const data=await rpc.call('author_auto_post_ig_stage_v1',{p_user:c.userId,p_author:c.authorId,p_session:c.sessionHash,p_candidates:candidates,p_expires:expiresAt})
  if(!Array.isArray(data.accounts)||data.accounts.length!==accounts.length||!Number.isFinite(Date.parse(data.expiresAt))||new Set(data.accounts.map(a=>a?.externalId)).size!==accounts.length||!data.accounts.every(a=>accounts.some(x=>x.externalId===a?.externalId&&x.displayName===a.displayName)))throw autoPostError('IG_SELECTION_RESPONSE_INVALID',503)
  return {selectionId:autoPostId(data.selectionId,503),expiresAt:data.expiresAt,accounts:data.accounts.map(({externalId,displayName})=>({externalId,displayName}))}
 },async select(context,{selectionId,externalId}={}){
  const c=authorConnectionContext(context)
  if(!authorExternalId('instagram',externalId))throw autoPostError('IG_SELECTION_INVALID')
  const data=await rpc.call('author_auto_post_ig_select_v1',{p_user:c.userId,p_author:c.authorId,p_session:c.sessionHash,p_selection:autoPostId(selectionId),p_external:externalId})
  return {connectionId:autoPostId(data.connection_id,503),platform:'instagram'}
 }}
}
