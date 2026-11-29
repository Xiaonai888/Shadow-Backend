import {createCipheriv,randomBytes} from 'node:crypto'
import {SocialOAuthError} from './socialOAuthState.service.js'

const fail=(code,status=400)=>new SocialOAuthError(code,status)
const opaque=(v,max=256)=>typeof v==='string'&&v.length>0&&v.length<=max&&!/\s/.test(v)
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
function seal(account,env){
  if(!/^[a-fA-F0-9]{64}$/.test(env.SOCIAL_MEDIA_TOKEN_KEY||''))throw fail('SOCIAL_OAUTH_VAULT_UNAVAILABLE',503)
  const iv=randomBytes(12),cipher=createCipheriv('aes-256-gcm',Buffer.from(env.SOCIAL_MEDIA_TOKEN_KEY,'hex'),iv)
  cipher.setAAD(Buffer.from(JSON.stringify(['shadow-tiktok-v1',account.appKey,account.externalId])))
  const data=Buffer.concat([cipher.update(JSON.stringify({accessToken:account.accessToken,refreshToken:account.refreshToken}),'utf8'),cipher.final()])
  return ['v1',iv.toString('base64url'),cipher.getAuthTag().toString('base64url'),data.toString('base64url')].join('.')
}
const safeFields='id,external_id,display_name,scope,token_expires_at,refresh_expires_at,updated_at'
export function createTikTokAccountStore({db,env=process.env,clock=Date.now}={}){
  if(typeof db?.from!=='function')throw TypeError('SOCIAL_TIKTOK_DB_REQUIRED')
  const appKey=()=>{const key=env.SOCIAL_TIKTOK_CLIENT_KEY;if(!opaque(key))throw fail('SOCIAL_TIKTOK_CONFIG_REQUIRED',503);return key}
  function safe(r){
    if(!uuid(r?.id)||!opaque(r.external_id)||typeof r.display_name!=='string'||!r.display_name.trim()||typeof r.scope!=='string'||!Number.isFinite(Date.parse(r.token_expires_at))||!Number.isFinite(Date.parse(r.refresh_expires_at)))throw fail('SOCIAL_TIKTOK_DATABASE_FAILED',503)
    return {id:r.id,external_id:r.external_id,display_name:r.display_name,scope:r.scope,token_expires_at:r.token_expires_at,refresh_expires_at:r.refresh_expires_at,updated_at:r.updated_at,status:Date.parse(r.refresh_expires_at)<=clock()?'reauth_required':Date.parse(r.token_expires_at)<=clock()?'refresh_required':'connected',publishing_enabled:false}
  }
  async function checked(fn){let r;try{r=await fn()}catch{throw fail('SOCIAL_TIKTOK_DATABASE_FAILED',503)}if(r?.error||r?.data==null)throw fail('SOCIAL_TIKTOK_DATABASE_FAILED',503);return r.data}
  return Object.freeze({
    async save(a){
      const now=clock()
      if(a?.appKey!==appKey()||!opaque(a.externalId)||!opaque(a.accessToken,16384)||!opaque(a.refreshToken,16384)||typeof a.displayName!=='string'||!a.displayName.trim()||[...a.displayName].length>300||typeof a.scope!=='string'||a.scope.length>1024||!a.scope.split(',').map(s=>s.trim()).includes('user.info.basic')||![a.expiresAt,a.refreshExpiresAt].every(t=>typeof t==='string'&&Date.parse(t)>now))throw fail('SOCIAL_TIKTOK_ACCOUNT_INVALID')
      const row={app_key:a.appKey,external_id:a.externalId,display_name:a.displayName.trim(),scope:a.scope,credential_ciphertext:seal(a,env),token_expires_at:a.expiresAt,refresh_expires_at:a.refreshExpiresAt,updated_at:new Date(now).toISOString()}
      return safe(await checked(()=>db.from('social_tiktok_accounts').upsert(row,{onConflict:'app_key,external_id'}).select(safeFields).single()))
    },
    async list(page=1){
      if(typeof page==='string'&&/^[1-9]\d{0,3}$/.test(page))page=Number(page)
      if(!Number.isInteger(page)||page<1||page>9999)throw fail('SOCIAL_TIKTOK_PAGE_INVALID')
      const start=(page-1)*10,key=appKey()
      const rows=await checked(()=>db.from('social_tiktok_accounts').select(safeFields).eq('app_key',key).order('created_at',{ascending:false}).order('id').range(start,start+10))
      if(!Array.isArray(rows)||rows.length>11)throw fail('SOCIAL_TIKTOK_DATABASE_FAILED',503)
      return {items:rows.slice(0,10).map(safe),page,hasMore:rows.length>10,publishing_enabled:false}
    }
  })
}
