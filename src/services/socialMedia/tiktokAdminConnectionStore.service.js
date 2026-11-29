import {createHash,randomBytes} from 'node:crypto'
import {TikTokOAuthError,validTikTokOpenId} from './tiktokOAuthTransport.service.js'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const statePattern=/^[A-Za-z0-9_-]{43}$/
const languages=new Set(['km','en','zh','ko','ja'])
const date=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const digest=v=>createHash('sha256').update(v).digest('hex')
const fail=(code,status=400)=>{throw new TikTokOAuthError(code,status)}
const id=v=>{if(typeof v!=='string'||!uuid.test(v))fail('SOCIAL_TIKTOK_ID_INVALID');return v.toLowerCase()}
const revision=v=>{if(!date(v))fail('SOCIAL_TIKTOK_REVISION_INVALID');return v}
function identity(ctx,client){
  if(typeof ctx?.actorId!=='string'||!ctx.actorId||ctx.actorId.length>128||typeof ctx.sessionHash!=='string'||!(/^[0-9a-f]{64}$/).test(ctx.sessionHash))fail('SOCIAL_TIKTOK_SESSION_INVALID',401)
  return {p_actor:ctx.actorId,p_session:ctx.sessionHash,p_client:client}
}
export function createTikTokAdminConnectionStore({db,clientKey}={}){
  if(typeof db?.rpc!=='function'||typeof clientKey!=='function')throw new TypeError('SOCIAL_TIKTOK_STORE_DEPENDENCIES')
  const client=()=>{const v=clientKey();if(typeof v!=='string'||!(/^[A-Za-z0-9_-]{1,128}$/).test(v))fail('SOCIAL_TIKTOK_CONFIG_INVALID',503);return v}
  async function call(name,args){let r;try{r=await db.rpc(name,args)}catch{fail('SOCIAL_TIKTOK_DATABASE_FAILED',503)}if(r?.error)fail('SOCIAL_TIKTOK_DATABASE_FAILED',503);return r?.data}
  function bool(r){if(typeof r!=='boolean')fail('SOCIAL_TIKTOK_DATABASE_RESPONSE_INVALID',503);return r}
  return {
    async issue(ctx){const state=randomBytes(32).toString('base64url');if(!bool(await call('social_tiktok_state_issue_v12',{...identity(ctx,client()),p_hash:digest(state)})))fail('SOCIAL_TIKTOK_STATE_LIMIT',429);return state},
    async consume(ctx,state){if(typeof state!=='string'||!statePattern.test(state))fail('SOCIAL_TIKTOK_STATE_INVALID');return bool(await call('social_tiktok_state_consume_v12',{...identity(ctx,client()),p_hash:digest(state)}))},
    async save(account,cipher){
      if(!validTikTokOpenId(account?.externalId)||typeof account.displayName!=='string'||!account.displayName.trim()||Array.from(account.displayName).length>300||!date(account.expiresAt)||!date(account.refreshExpiresAt)||typeof cipher!=='string'||cipher.length>65536||!(/^tt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/).test(cipher))fail('SOCIAL_TIKTOK_ACCOUNT_INVALID')
      const data=await call('social_tiktok_account_save_v12',{p_client:client(),p_external:account.externalId,p_name:account.displayName,p_cipher:cipher,p_expires:account.expiresAt,p_refresh_expires:account.refreshExpiresAt})
      if(typeof data!=='string'||!uuid.test(data))fail('SOCIAL_TIKTOK_DATABASE_RESPONSE_INVALID',503)
      return {id:data,platform:'tiktok',externalId:account.externalId,displayName:account.displayName}
    },
    async list({language='all',page=1}={}){
      if(!['all','unassigned',...languages].includes(language)||!Number.isInteger(page)||page<1||page>1000)fail('SOCIAL_TIKTOK_LIST_INVALID')
      const r=await call('social_tiktok_account_list_v12',{p_client:client(),p_language:language,p_page:page})
      if(!Array.isArray(r?.items)||r.items.length>10||r.page!==page||typeof r.hasMore!=='boolean')fail('SOCIAL_TIKTOK_DATABASE_RESPONSE_INVALID',503)
      const items=r.items.map(x=>{
        if(!uuid.test(x?.id||'')||!validTikTokOpenId(x.external_id)||typeof x.display_name!=='string'||!x.display_name.trim()||Array.from(x.display_name).length>300||(x.promotion_language!==null&&!languages.has(x.promotion_language))||!['connected','refresh_required','reauth_required'].includes(x.status)||![x.updated_at,x.token_expires_at,x.refresh_expires_at].every(date))fail('SOCIAL_TIKTOK_DATABASE_RESPONSE_INVALID',503)
        return {id:x.id,platform:'tiktok',externalId:x.external_id,displayName:x.display_name,language:x.promotion_language,status:x.status,expiresAt:x.token_expires_at,refreshExpiresAt:x.refresh_expires_at,revision:x.updated_at,autoPostAvailable:false}
      })
      return {items,page,hasMore:r.hasMore,pageSize:10}
    },
    async setLanguage(accountId,language,version){if(language!==null&&!languages.has(language))fail('SOCIAL_TIKTOK_LANGUAGE_INVALID');if(!bool(await call('social_tiktok_account_language_v12',{p_client:client(),p_id:id(accountId),p_language:language,p_revision:revision(version)})))fail('SOCIAL_TIKTOK_ACCOUNT_CONFLICT',409);return {state:'saved'}},
    async remove(accountId,version){if(!bool(await call('social_tiktok_account_remove_v12',{p_client:client(),p_id:id(accountId),p_revision:revision(version)})))fail('SOCIAL_TIKTOK_ACCOUNT_CONFLICT',409);return {state:'removed',providerRevoked:false}}
  }
}
