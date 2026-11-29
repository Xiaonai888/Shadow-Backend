import {normalizeTikTokGrantedScopes} from './tiktokPostingScopes.service.js'
const uuid=v=>typeof v==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v)
const external=v=>typeof v==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(v)
const token=v=>typeof v==='string'&&/^[\x21-\x7e]{1,8192}$/.test(v)
const cipher=v=>typeof v==='string'&&v.length<=65536&&/^tt1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(v)
const future=(v,now)=>typeof v==='string'&&Number.isFinite(Date.parse(v))&&Date.parse(v)>now
const failure=()=>new Error('SOCIAL_TIKTOK_REFRESH_DATABASE_FAILED')
export function createTikTokTokenMaintenance({db,oauth,clientKey,encrypt,decrypt,clock=Date.now,onError=()=>{}}={}){
  if(![db?.rpc,oauth?.refresh,clientKey,encrypt,decrypt,clock,onError].every(fn=>typeof fn==='function'))throw new TypeError('SOCIAL_TIKTOK_REFRESH_DEPENDENCIES')
  let running=false
  const report=code=>{try{onError({code})}catch{}}
  async function rpc(name,args){let r;try{r=await db.rpc(name,args)}catch{throw failure()}if(r?.error||r?.data==null)throw failure();return r.data}
  async function finish(key,row,next=null){
    const result=await rpc('social_tiktok_refresh_finish_v13',{p_client:key,p_id:row.id,p_lease:row.refresh_lease_id,p_cipher:next?.cipher??null,p_expires:next?.expiresAt??null,p_refresh_expires:next?.refreshExpiresAt??null,p_reauth:next===null})
    if(typeof result!=='boolean')throw failure()
    return result
  }
  return Object.freeze({async run(){
    if(running)return {state:'busy'}
    running=true
    const result={state:'ok',claimed:0,refreshed:0,reauth:0,stale:0,failed:0}
    try{
      const key=clientKey()
      if(!external(key))throw new Error('SOCIAL_TIKTOK_CONFIG_INVALID')
      for(let i=0;i<3;i++){
        const rows=await rpc('social_tiktok_refresh_claim_v13',{p_client:key})
        if(!Array.isArray(rows)||rows.length>1)throw failure()
        if(!rows.length)break
        const row=rows[0],now=clock()
        if(!uuid(row?.id)||!uuid(row.refresh_lease_id)||!external(row.external_id)||!cipher(row.token_ciphertext)||!Number.isFinite(now)||!future(row.refresh_lease_until,now))throw failure()
        result.claimed++
        let next=null
        try{
          const current=decrypt(row.external_id,row.token_ciphertext)
          if(!token(current?.refreshToken)||!future(current.refreshExpiresAt,clock()))throw new Error('SOCIAL_TIKTOK_REFRESH_INVALID')
          const fresh=await oauth.refresh({externalId:row.external_id,refreshToken:current.refreshToken})
          if(fresh?.externalId!==row.external_id||!token(fresh.accessToken)||!token(fresh.refreshToken)||!future(fresh.expiresAt,clock())||!future(fresh.refreshExpiresAt,clock()))throw new Error('SOCIAL_TIKTOK_REFRESH_RESPONSE_INVALID')
          const scope=normalizeTikTokGrantedScopes(fresh.scope)
          const sealed=encrypt(row.external_id,{...fresh,scope})
          if(!cipher(sealed)||sealed===row.token_ciphertext)throw new Error('SOCIAL_TIKTOK_VAULT_INVALID')
          next={cipher:sealed,expiresAt:fresh.expiresAt,refreshExpiresAt:fresh.refreshExpiresAt}
        }catch{report('SOCIAL_TIKTOK_REFRESH_REAUTH_REQUIRED')}
        try{
          const saved=await finish(key,row,next)
          if(!saved){result.stale++;continue}
          if(next)result.refreshed++;else result.reauth++
        }catch{result.failed++;report('SOCIAL_TIKTOK_REFRESH_PERSIST_FAILED');break}
      }
      return result
    }finally{running=false}
  }})
}
