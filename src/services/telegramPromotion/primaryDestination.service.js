import {PromotionDestinationError,promotionDestinationBotToken,createTelegramDestinationVerifier} from './destinationRegistry.service.js'
const languages=new Set(['km','en','zh','ko','ja'])
const fail=(code,status=400)=>{throw new PromotionDestinationError(code,status)}
const primaryId=v=>typeof v==='string'&&/^-100\d{1,13}$/.test(v)&&Number.isSafeInteger(Number(v))
const chatId=v=>typeof v==='string'&&/^-[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))
const validDate=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
const username=v=>typeof v==='string'&&/^@[A-Za-z0-9_]{5,32}$/.test(v)
function lang(v){if(!languages.has(v))fail('TELEGRAM_DESTINATION_LANGUAGE_INVALID');return v}
function project(data,language){
  if(data?.language!==language||typeof data.enabled!=='boolean'||!validDate(data.revision)||(data.chatId!==null&&!chatId(data.chatId))||((data.kind===null)!==(data.title===null))||(data.kind!==null&&(!['channel','group'].includes(data.kind)||!primaryId(data.chatId)||typeof data.title!=='string'||!data.title.trim()||Array.from(data.title).length>200)))fail('TELEGRAM_PRIMARY_RESPONSE_INVALID',503)
  return {language,chatId:data.chatId,kind:data.kind,title:data.title,enabled:data.enabled,revision:data.revision}
}
export function createPrimaryPromotionDestination({db,token=promotionDestinationBotToken,verify=createTelegramDestinationVerifier()}={}){
  if(typeof db?.rpc!=='function'||typeof token!=='function'||typeof verify!=='function')throw new TypeError('TELEGRAM_PRIMARY_DEPENDENCIES')
  async function rpc(name,args){let r;try{r=await db.rpc(name,args)}catch{fail('TELEGRAM_PRIMARY_DATABASE_FAILED',503)}if(r?.error)fail('TELEGRAM_PRIMARY_DATABASE_FAILED',503);return r?.data}
  return {
    async get(language){language=lang(language);const data=await rpc('telegram_promotion_primary_get_v1',{p_language:language});if(data===null)fail('TELEGRAM_PRIMARY_NOT_FOUND',404);return project(data,language)},
    async set(language,body){
      language=lang(language)
      const chat=typeof body?.chatId==='string'?body.chatId.trim():null
      if(!chat||(!chatId(chat)&&!username(chat))||!validDate(body?.revision))fail('TELEGRAM_PRIMARY_INPUT_INVALID')
      if(chatId(chat)&&!primaryId(chat))fail('TELEGRAM_PRIMARY_SUPERGROUP_REQUIRED',422)
      const secret=token(language)
      if(typeof secret!=='string'||!/^\d+:[A-Za-z0-9_-]+$/.test(secret))fail('TELEGRAM_DESTINATION_BOT_NOT_CONFIGURED',409)
      const verified=await verify({token:secret,chat})
      if(!primaryId(verified?.chatId))fail('TELEGRAM_PRIMARY_SUPERGROUP_REQUIRED',422)
      if((chatId(chat)&&chat!==verified.chatId)||!['channel','group'].includes(verified.kind)||typeof verified.title!=='string'||!verified.title.trim()||Array.from(verified.title).length>200)fail('TELEGRAM_PRIMARY_RESPONSE_INVALID',503)
      const data=await rpc('telegram_promotion_primary_set_v1',{p_language:language,p_chat_id:verified.chatId,p_kind:verified.kind,p_title:verified.title,p_revision:body.revision})
      if(data?.state==='not_found')fail('TELEGRAM_PRIMARY_NOT_FOUND',404)
      if(['conflict','primary_exists','destination_conflict'].includes(data?.state))fail(`TELEGRAM_PRIMARY_${data.state.toUpperCase()}`,409)
      if(data?.state==='invalid')fail('TELEGRAM_PRIMARY_INPUT_INVALID')
      if(data?.state!=='saved')fail('TELEGRAM_PRIMARY_RESPONSE_INVALID',503)
      const item=project(data.item,language)
      if(item.chatId!==verified.chatId||item.kind!==verified.kind||item.enabled)fail('TELEGRAM_PRIMARY_RESPONSE_INVALID',503)
      return {item}
    }
  }
}
