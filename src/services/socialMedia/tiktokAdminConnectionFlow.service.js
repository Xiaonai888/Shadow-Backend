import {createHash} from 'node:crypto'
import {TikTokOAuthError} from './tiktokOAuthTransport.service.js'
import {encryptTikTokTokens} from './tiktokTokenVault.service.js'
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const fail=(code,status=400)=>{throw new TikTokOAuthError(code,status)}
export function verifiedTikTokAdminContext(req){
  if(req?.admin?.has_all_permissions!==true)fail('SOCIAL_ADMIN_PERMISSION_REQUIRED',403)
  const actorId=req.admin.admin_id,sessionId=req.admin.session?.id,deviceId=req.admin.device?.id,bearer=req.headers?.authorization
  if(typeof actorId!=='string'||!actorId||actorId.length>128||typeof sessionId!=='string'||!uuid.test(sessionId)||typeof deviceId!=='string'||!uuid.test(deviceId)||typeof bearer!=='string'||bearer.length>16400||!/^Bearer [^\s]+$/.test(bearer))fail('SOCIAL_TIKTOK_SESSION_INVALID',401)
  return {actorId,sessionHash:createHash('sha256').update(JSON.stringify([sessionId.toLowerCase(),deviceId.toLowerCase()])).digest('hex')}
}
function body(req,keys){const b=req.body;if(!b||typeof b!=='object'||Array.isArray(b)||Object.keys(b).length!==keys.length||!keys.every(k=>Object.hasOwn(b,k)))fail('SOCIAL_TIKTOK_INPUT_INVALID');return b}
export function createTikTokAdminConnectionFlow({store,oauth,encrypt=encryptTikTokTokens}={}){
  if(![store?.issue,store?.consume,store?.save,store?.list,store?.setLanguage,store?.remove,oauth?.authorizationUrl,oauth?.complete,encrypt].every(f=>typeof f==='function'))throw new TypeError('SOCIAL_TIKTOK_FLOW_DEPENDENCIES')
  return {
    async start(req){const ctx=verifiedTikTokAdminContext(req);body(req,[]);const state=await store.issue(ctx);return {state,url:oauth.authorizationUrl(state),expiresIn:600}},
    async complete(req){const ctx=verifiedTikTokAdminContext(req),{code,state}=body(req,['code','state']);const account=await oauth.complete({code,state,consumeState:value=>store.consume(ctx,value)});const cipher=encrypt(account.externalId,account);return {account:await store.save(account,cipher),autoPostAvailable:false}},
    async list(req){verifiedTikTokAdminContext(req);const q=req.query||{};if(Object.keys(q).some(k=>!['language','page'].includes(k))||(q.page!==undefined&&(typeof q.page!=='string'||!/^\d{1,4}$/.test(q.page))))fail('SOCIAL_TIKTOK_LIST_INVALID');return store.list({language:q.language??'all',page:q.page===undefined?1:Number(q.page)})},
    async setLanguage(req){verifiedTikTokAdminContext(req);const {language,revision}=body(req,['language','revision']);return store.setLanguage(req.params.id,language,revision)},
    async remove(req){verifiedTikTokAdminContext(req);const {revision}=body(req,['revision']);return store.remove(req.params.id,revision)}
  }
}
export function wrapTikTokAdminOperation(fn,{onError=()=>{}}={}){
  return async(req,res)=>{try{return res.json({ok:true,...await fn(req)})}catch(error){const known=error instanceof TikTokOAuthError&&/^SOCIAL_[A-Z0-9_]{1,90}$/.test(error.code||'')&&Number.isInteger(error.status)&&error.status>=400&&error.status<=599;const code=known?error.code:'SOCIAL_TIKTOK_REQUEST_FAILED',status=known?error.status:500;if(status>=500)try{onError(code)}catch{};return res.status(status).json({ok:false,code,message:code})}}
}
