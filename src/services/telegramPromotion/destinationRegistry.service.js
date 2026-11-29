const languages=new Set(['km','en','zh','ko','ja'])
const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const chatId=v=>typeof v==='string'&&/^-[1-9]\d{0,15}$/.test(v)&&Number.isSafeInteger(Number(v))
const userName=v=>typeof v==='string'&&/^@[A-Za-z0-9_]{5,32}$/.test(v)
const validDate=v=>typeof v==='string'&&Number.isFinite(Date.parse(v))
export class PromotionDestinationError extends Error{
  constructor(code,status=400){super(code);this.code=code;this.status=status}
}
const fail=(code,status)=>{throw new PromotionDestinationError(code,status)}
function language(v){if(!languages.has(v))fail('TELEGRAM_DESTINATION_LANGUAGE_INVALID');return v}
function id(v){if(typeof v!=='string'||!uuid.test(v))fail('TELEGRAM_DESTINATION_ID_INVALID');return v.toLowerCase()}
function revision(v){if(!validDate(v))fail('TELEGRAM_DESTINATION_REVISION_REQUIRED');return v}
function inputChat(v){if(typeof v!=='string'||(!chatId(v.trim())&&!userName(v.trim())))fail('TELEGRAM_DESTINATION_CHAT_INVALID');return v.trim()}
function configuredToken(token){return typeof token==='string'&&/^\d+:[A-Za-z0-9_-]+$/.test(token)}
export function promotionDestinationBotToken(lang,env=process.env){return String(env[`TELEGRAM_PROMOTION_BOT_TOKEN_${language(lang).toUpperCase()}`]||env.TELEGRAM_PROMOTION_BOT_TOKEN||'').trim()}
export function createTelegramDestinationVerifier({fetchImpl=globalThis.fetch}={}){
  if(typeof fetchImpl!=='function')throw new TypeError('TELEGRAM_DESTINATION_FETCH_REQUIRED')
  return async function verify({token,chat}){
    if(!configuredToken(token))fail('TELEGRAM_DESTINATION_BOT_NOT_CONFIGURED',409)
    const target=inputChat(chat)
    async function request(method,body={}){
      let response,data
      try{response=await fetchImpl(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000)});data=await response.json()}catch{fail('TELEGRAM_DESTINATION_VERIFY_UNAVAILABLE',502)}
      if(!response.ok||data?.ok!==true)fail('TELEGRAM_DESTINATION_VERIFY_REJECTED',422)
      return data.result
    }
    const info=await request('getChat',{chat_id:target})
    const canonical=String(info?.id??'')
    if(!chatId(canonical)||typeof info.id!=='number'||!Number.isSafeInteger(info.id)||(chatId(target)&&target!==canonical)||!['channel','group','supergroup'].includes(info.type)||typeof info.title!=='string'||!info.title.trim())fail('TELEGRAM_DESTINATION_CHAT_UNSUPPORTED',422)
    const bot=await request('getMe')
    if(bot?.is_bot!==true||!Number.isSafeInteger(bot.id)||bot.id<=0)fail('TELEGRAM_DESTINATION_BOT_INVALID',422)
    const member=await request('getChatMember',{chat_id:canonical,user_id:bot.id})
    if(member?.user?.id!==bot.id||!['administrator','creator'].includes(member.status)||(info.type==='channel'&&member.status==='administrator'&&member.can_post_messages!==true))fail('TELEGRAM_DESTINATION_BOT_PERMISSION_REQUIRED',422)
    return {chatId:canonical,kind:info.type==='channel'?'channel':'group',title:Array.from(info.title.trim()).slice(0,200).join('')}
  }
}
function project(row){
  if(!row||!uuid.test(row.id||'')||!chatId(row.chat_id)||!['channel','group'].includes(row.kind)||typeof row.title!=='string'||!row.title.trim()||Array.from(row.title).length>200||typeof row.enabled!=='boolean'||!validDate(row.updated_at))fail('TELEGRAM_DESTINATION_RESPONSE_INVALID',503)
  return {id:row.id,chatId:row.chat_id,kind:row.kind,title:row.title,enabled:row.enabled,revision:row.updated_at}
}
const errors={invalid:['TELEGRAM_DESTINATION_INPUT_INVALID',400],not_found:['TELEGRAM_DESTINATION_NOT_FOUND',404],legacy_exists:['TELEGRAM_DESTINATION_ALREADY_LEGACY',409],language_conflict:['TELEGRAM_DESTINATION_LANGUAGE_CONFLICT',409],limit:['TELEGRAM_DESTINATION_LIMIT',409],conflict:['TELEGRAM_DESTINATION_CONFLICT',409]}
function rejectState(state){const e=Object.hasOwn(errors,state)?errors[state]:['TELEGRAM_DESTINATION_RESPONSE_INVALID',503];fail(...e)}
export function createPromotionDestinationRegistry({db,token=promotionDestinationBotToken,verify=createTelegramDestinationVerifier()}={}){
  if(!db?.rpc||typeof token!=='function'||typeof verify!=='function')throw new TypeError('TELEGRAM_DESTINATION_DEPENDENCIES')
  async function call(name,args){let response;try{response=await db.rpc(name,args)}catch{fail('TELEGRAM_DESTINATION_DATABASE_FAILED',503)}if(response?.error)fail('TELEGRAM_DESTINATION_DATABASE_FAILED',503);return response?.data}
  return {
    async list(lang){
      lang=language(lang);const data=await call('telegram_promotion_destinations_list_v1',{p_language:lang})
      if(data===null)fail('TELEGRAM_DESTINATION_NOT_FOUND',404)
      if(data?.language!==lang||typeof data.promotionEnabled!=='boolean'||(data.legacyChatId!==null&&!chatId(data.legacyChatId))||!Array.isArray(data.items)||data.items.length>20)fail('TELEGRAM_DESTINATION_RESPONSE_INVALID',503)
      const items=data.items.map(project)
      return {language:lang,legacyChatId:data.legacyChatId,promotionEnabled:data.promotionEnabled,botConfigured:configuredToken(token(lang)),items}
    },
    async add(lang,body){
      lang=language(lang);const chat=inputChat(body?.chatId),secret=token(lang)
      if(!configuredToken(secret))fail('TELEGRAM_DESTINATION_BOT_NOT_CONFIGURED',409)
      const verified=await verify({token:secret,chat})
      if(!chatId(verified?.chatId)||!['channel','group'].includes(verified.kind)||typeof verified.title!=='string'||!verified.title.trim()||Array.from(verified.title).length>200)fail('TELEGRAM_DESTINATION_RESPONSE_INVALID',503)
      const data=await call('telegram_promotion_destination_add_v1',{p_language:lang,p_chat_id:verified.chatId,p_kind:verified.kind,p_title:verified.title})
      if(!['saved','exists'].includes(data?.state))rejectState(data?.state)
      return {state:data.state,item:project(data.item)}
    },
    async setEnabled(lang,itemId,body){
      lang=language(lang);itemId=id(itemId);if(typeof body?.enabled!=='boolean')fail('TELEGRAM_DESTINATION_INPUT_INVALID')
      const data=await call('telegram_promotion_destination_enable_v1',{p_language:lang,p_id:itemId,p_enabled:body.enabled,p_revision:revision(body.revision)})
      if(data?.state!=='saved')rejectState(data?.state)
      return {item:project(data.item)}
    },
    async remove(lang,itemId,body){
      const data=await call('telegram_promotion_destination_remove_v1',{p_language:language(lang),p_id:id(itemId),p_revision:revision(body?.revision)})
      if(data!=='removed')rejectState(data)
      return {state:'removed'}
    }
  }
}
