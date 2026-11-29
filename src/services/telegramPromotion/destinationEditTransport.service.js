import {DestinationDeliveryError} from './destinationDeliveryTransport.service.js'
const bad=()=>new DestinationDeliveryError('DESTINATION_EDIT_INVALID',{status:400})
const unknown=()=>new DestinationDeliveryError('DESTINATION_EDIT_RESULT_UNKNOWN',{uncertain:true})
export async function editPromotionDestination({token,chatId,messageId,message,fetchImpl=globalThis.fetch}){
  if(typeof token!=='string'||!/^\d+:[A-Za-z0-9_-]+$/.test(token)||typeof chatId!=='string'||!/^-[1-9]\d{0,15}$/.test(chatId)||!Number.isSafeInteger(Number(chatId))||!Number.isSafeInteger(messageId)||messageId<=0||typeof message?.caption!=='string'||message.caption.length>1000)throw bad()
  const payload={chat_id:chatId,message_id:messageId,caption:message.caption}
  if(message.caption_entities!==undefined){if(!Array.isArray(message.caption_entities)||message.caption_entities.some(e=>!e||!Number.isInteger(e.offset)||!Number.isInteger(e.length)||e.offset<0||e.length<1||e.offset+e.length>message.caption.length))throw bad();payload.caption_entities=message.caption_entities}
  if(!Array.isArray(message.media)&&message.reply_markup?.inline_keyboard?.length)payload.reply_markup=message.reply_markup
  let r,data
  try{r=await fetchImpl(`https://api.telegram.org/bot${token}/editMessageCaption`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(payload),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});data=await r.json()}catch{throw unknown()}
  if(!r.ok||data?.ok!==true){
    const status=Number(data?.error_code||r.status)||null,delay=Number(data?.parameters?.retry_after)
    if(status===400&&/message is not modified/i.test(String(data?.description||'')))return {unchanged:true}
    throw new DestinationDeliveryError('DESTINATION_EDIT_PROVIDER_REJECTED',{status,retryAfter:Number.isFinite(delay)&&delay>0?delay:null,uncertain:!status||status>=500||status<400})
  }
  if(data.result?.message_id!==messageId||String(data.result?.chat?.id)!==chatId)throw unknown()
  return {unchanged:false}
}
