import {autoPostError,autoPostId} from './authorAutoPostRpc.service.js'
import {authorExternalId} from './authorAutoPostTokenVault.service.js'
const cipher=v=>typeof v==='string'&&v.length<=100000&&/^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)
export function createAuthorAutoPostRefreshStore(db){
 if(typeof db?.rpc!=='function')throw new TypeError('AUTHOR_AUTO_POST_DB_REQUIRED')
 async function call(name,args={}){
  let r
  try{r=await db.rpc(name,args)}catch{throw autoPostError('REFRESH_DATABASE_ERROR',503)}
  if(r?.error||!r?.data||typeof r.data.state!=='string')throw autoPostError('REFRESH_DATABASE_ERROR',503)
  return r.data
 }
 return {async claim(){
  const r=await call('author_auto_post_refresh_claim_v1')
  if(r.state==='idle')return {state:'idle'}
  if(r.state==='reauth_required')return {state:r.state,connection_id:autoPostId(r.connection_id,503),reason:r.reason}
  if(r.state!=='claimed'||!['threads','tiktok'].includes(r.platform)||!authorExternalId(r.platform,r.external_id)||!cipher(r.token_ciphertext)||r.platform==='tiktok'&&!cipher(r.refresh_ciphertext))throw autoPostError('REFRESH_RESPONSE_INVALID',503)
  return {state:r.state,connection_id:autoPostId(r.connection_id,503),author_id:autoPostId(r.author_id,503),lease_id:autoPostId(r.lease_id,503),platform:r.platform,external_id:r.external_id,token_ciphertext:r.token_ciphertext,refresh_ciphertext:r.refresh_ciphertext??null}
 },async finish(row,result){
  const reauth=result?.reauth===true
  if(!reauth&&(!cipher(result?.cipher)||!Number.isFinite(Date.parse(result?.expiresAt))||row.platform==='tiktok'&&(!cipher(result.refreshCipher)||!Number.isFinite(Date.parse(result.refreshExpiresAt)))))throw autoPostError('REFRESH_RESULT_INVALID',503)
  const r=await call('author_auto_post_refresh_finish_v1',{p_connection:autoPostId(row.connection_id),p_lease:autoPostId(row.lease_id),p_cipher:reauth?null:result.cipher,p_expires:reauth?null:result.expiresAt,p_refresh_cipher:reauth?null:result.refreshCipher??null,p_refresh_expires:reauth?null:result.refreshExpiresAt??null,p_reauth:reauth})
  if(r.state==='conflict')return {state:'conflict'}
  if(r.state!=='ok'||r.status!==(reauth?'reauth_required':'connected'))throw autoPostError('REFRESH_RESPONSE_INVALID',503)
  return {state:reauth?'reauth_required':'refreshed',connection_id:row.connection_id}
 }}
}
