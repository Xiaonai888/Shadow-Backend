import {isTikTokJobId,tikTokQueueError} from './tiktokPostingQueueModel.service.js'
import {tikTokPostingCapabilities} from './tiktokPostingScopes.service.js'
const fail=code=>{throw tikTokQueueError(code)}
const future=(value,now)=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&Date.parse(value)>now
export function createTikTokPostingCredentials({db,clientKey,decrypt,env=process.env,clock=Date.now}={}){
  if(![db?.from,clientKey,decrypt,clock].every(fn=>typeof fn==='function'))throw TypeError('SOCIAL_TIKTOK_CREDENTIAL_DEPENDENCIES')
  return async function loadCredentials(job){
    const id=job?.account_id,key=clientKey(),now=clock()
    if(!isTikTokJobId(id)||typeof key!=='string'||!/^[A-Za-z0-9_-]{1,128}$/.test(key)||!Number.isFinite(now)||!['promotion','event'].includes(job.source)||!['km','en','zh','ja','ko'].includes(job.language)||!['upload','status'].includes(job.phase))fail('SOCIAL_TIKTOK_CREDENTIAL_INPUT_INVALID')
    let response
    try{response=await db.from('social_tiktok_admin_connections').select('id,client_key,external_id,promotion_language,refresh_state,token_ciphertext,token_expires_at,refresh_expires_at').eq('id',id).eq('client_key',key).maybeSingle()}catch{fail('SOCIAL_TIKTOK_CREDENTIAL_DATABASE_FAILED')}
    if(!response||response.error||response.data===undefined)fail('SOCIAL_TIKTOK_CREDENTIAL_DATABASE_FAILED')
    const row=response.data
    if(!row||row.id!==id||row.client_key!==key||row.refresh_state!=='ready'||!future(row.token_expires_at,now+30000)||!future(row.refresh_expires_at,now)||job.phase==='upload'&&job.source==='promotion'&&row.promotion_language!==job.language)return null
    let credentials,capabilities
    try{credentials=await decrypt(row.external_id,row.token_ciphertext,env);capabilities=tikTokPostingCapabilities(credentials.scope,env)}catch{fail('SOCIAL_TIKTOK_CREDENTIAL_INVALID')}
    if(!future(credentials.expiresAt,now+30000)||!future(credentials.refreshExpiresAt,now)||typeof credentials.accessToken!=='string'||!/^[\x21-\x7e]{1,8192}$/.test(credentials.accessToken))return null
    if(!capabilities.draftUploadAvailable)fail('SOCIAL_TIKTOK_DRAFT_SCOPE_REQUIRED')
    return Object.freeze({accessToken:credentials.accessToken,expiresAt:credentials.expiresAt,scope:credentials.scope})
  }
}
