import {createAuthorAutoPostRpc,autoPostId,autoPostError} from './authorAutoPostRpc.service.js'
import {authorExternalId} from './authorAutoPostTokenVault.service.js'
import {authorConnectionContext} from './authorAutoPostConnections.service.js'
const allowed=['telegram','instagram','threads','tiktok']
export function createAuthorAutoPostOtherConnections({db,vault,clock=Date.now}={}){
 const rpc=createAuthorAutoPostRpc(db)
 if(typeof vault?.encrypt!=='function'||typeof clock!=='function')throw new TypeError('AUTHOR_AUTO_POST_CONNECTION_DEPENDENCIES')
 async function access(actor,platform){
  if(!allowed.includes(platform))throw autoPostError('INVALID')
  const userId=autoPostId(actor?.userId,401)
  const data=await rpc.call('author_auto_post_other_access_v1',{p_user:userId,p_platform:platform})
  return authorConnectionContext({userId,authorId:autoPostId(data.author_id,503),sessionBinding:actor.sessionBinding})
 }
 async function save(context,account){
  const c=authorConnectionContext(context),platform=account?.platform
  if(!allowed.includes(platform)||!authorExternalId(platform,account?.externalId)||typeof account.displayName!=='string'||!account.displayName.trim()||account.displayName.length>300||typeof account.token!=='string'||!account.token||account.token.length>16384||!Number.isFinite(clock()))throw autoPostError('INVALID')
  const expires=account.expiresAt??null
  if(platform==='telegram'?expires!==null:typeof expires!=='string'||!Number.isFinite(Date.parse(expires))||Date.parse(expires)<=clock())throw autoPostError('INVALID')
  const cipher=vault.encrypt(account.token,{ownerType:'author',ownerId:c.authorId,platform,externalId:account.externalId})
  if(typeof cipher!=='string'||cipher===account.token||cipher.length>100000||!/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(cipher))throw autoPostError('VAULT_UNAVAILABLE',503)
  const data=await rpc.call('author_auto_post_other_save_v1',{p_user:c.userId,p_author:c.authorId,p_platform:platform,p_external:account.externalId,p_name:account.displayName.trim(),p_cipher:cipher,p_expires:expires})
  return {connectionId:autoPostId(data.connection_id,503),platform,displayName:account.displayName.trim(),expiresAt:expires}
 }
 return {access,save}
}
