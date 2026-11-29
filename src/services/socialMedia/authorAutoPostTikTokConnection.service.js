import {createAuthorAutoPostRpc,autoPostError,autoPostId} from './authorAutoPostRpc.service.js'
import {authorConnectionContext} from './authorAutoPostConnections.service.js'
import {authorExternalId} from './authorAutoPostTokenVault.service.js'
const validToken=v=>typeof v==='string'&&/^[\x21-\x7e]{1,8192}$/.test(v)
export function createAuthorTikTokConnection({db,vault,clock=Date.now}={}){
 const rpc=createAuthorAutoPostRpc(db)
 if(typeof vault?.encrypt!=='function'||typeof clock!=='function')throw new TypeError('AUTHOR_AUTO_POST_TIKTOK_VAULT_REQUIRED')
 return {async save(context,account){
  const c=authorConnectionContext(context),now=clock()
  if(account?.platform!=='tiktok'||!authorExternalId('tiktok',account.externalId)||typeof account.displayName!=='string'||!account.displayName.trim()||account.displayName.length>300||!validToken(account.accessToken)||!validToken(account.refreshToken)||!Number.isFinite(now)||![account.expiresAt,account.refreshExpiresAt].every(v=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&Date.parse(v)>now))throw autoPostError('TIKTOK_ACCOUNT_INVALID')
  const scope=new Set(typeof account.scope==='string'?account.scope.split(',').map(s=>s.trim()):[])
  if(!scope.has('user.info.basic')||!scope.has('video.upload'))throw autoPostError('TIKTOK_PERMISSION_REQUIRED',403)
  const binding={ownerType:'author',ownerId:c.authorId,platform:'tiktok',externalId:account.externalId}
  const cipher=vault.encrypt(account.accessToken,binding),refresh=vault.encrypt('refresh:'+account.refreshToken,binding)
  if(![cipher,refresh].every(v=>typeof v==='string'&&v.length<=100000&&/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)))throw autoPostError('VAULT_UNAVAILABLE',503)
  const data=await rpc.call('author_auto_post_tiktok_save_v1',{p_user:c.userId,p_author:c.authorId,p_external:account.externalId,p_name:account.displayName.trim(),p_cipher:cipher,p_expires:account.expiresAt,p_refresh_cipher:refresh,p_refresh_expires:account.refreshExpiresAt})
  return {connectionId:autoPostId(data.connection_id,503),platform:'tiktok',displayName:account.displayName.trim(),expiresAt:account.expiresAt}
 }}
}
