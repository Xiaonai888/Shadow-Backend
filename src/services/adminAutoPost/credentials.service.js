import { AutoPostError } from './validation.service.js'
const fail=(code='AAP_DESTINATION_NOT_READY')=>{throw new AutoPostError(code,409)}
export function createAdminAutoPostCredentials({db,destinations,decryptToken,telegramToken,verifyTelegram,canPublish,clock=Date.now}={}){
  if(!db?.from||!destinations?.resolve||![decryptToken,telegramToken,verifyTelegram,canPublish,clock].every(x=>typeof x==='function'))throw new TypeError('AAP_CREDENTIAL_DEPENDENCIES')
  return async function credentials(job){
    if(!canPublish(job.platform,job.language))fail('AAP_PUBLISHING_UNAVAILABLE')
    const [current]=await destinations.resolve(job.language,[job.destinationId]);if(!current?.ready||current.platform!==job.platform||current.type!==job.type)fail()
    if(job.platform==='telegram'){
      const externalId=job.destinationId.slice(6),token=telegramToken(job.language)
      if(job.destinationId!==`tg:${job.language}:${externalId}`||!/^-[1-9]\d{0,15}$/.test(externalId)||!/^\d+:[A-Za-z0-9_-]+$/.test(token))fail()
      const verified=await verifyTelegram({token,chat:externalId});if(verified?.chatId!==externalId||verified.kind!==job.type)fail()
      return {externalId,token}
    }
    if(!/^fb:[0-9a-f-]{36}$/.test(job.destinationId))fail()
    const {data,error}=await db.from('social_media_connections').select('external_id,token_ciphertext,token_expires_at,status').eq('id',job.destinationId.slice(3)).eq('owner_type','admin').eq('owner_id','shadow').eq('platform','facebook').eq('promotion_language',job.language).maybeSingle()
    if(error||!data||data.status!=='connected'||!/^\d{1,40}$/.test(data.external_id)||data.token_expires_at!==null&&!(Date.parse(data.token_expires_at)>clock()))fail()
    const token=decryptToken(data.token_ciphertext,{ownerType:'admin',ownerId:'shadow',platform:'facebook',externalId:data.external_id})
    if(typeof token!=='string'||!token)fail();return {externalId:data.external_id,token}
  }
}
