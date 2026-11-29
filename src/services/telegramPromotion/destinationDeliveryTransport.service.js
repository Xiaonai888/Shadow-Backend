export class DestinationDeliveryError extends Error{
  constructor(code,{status=null,retryAfter=null,uncertain=false}={}){super(code);this.code=code;this.status=status;this.retryAfter=retryAfter;this.uncertain=uncertain}
}
const bad=()=>new DestinationDeliveryError('DELIVERY_PAYLOAD_INVALID',{status:400})
const unknown=()=>new DestinationDeliveryError('DELIVERY_RESULT_UNKNOWN',{uncertain:true})
const validMessageId=v=>Number.isSafeInteger(v)&&v>0
function photo(v){try{const u=new URL(v);if(u.protocol==='https:'&&!u.username&&!u.password)return u.href}catch{}throw bad()}
function caption(m){
  if(typeof m?.caption!=='string'||m.caption.length>1000)throw bad()
  const p={caption:m.caption}
  if(m.caption_entities!==undefined){if(!Array.isArray(m.caption_entities)||m.caption_entities.some(e=>!e||!Number.isInteger(e.offset)||!Number.isInteger(e.length)||e.offset<0||e.length<1||e.offset+e.length>m.caption.length))throw bad();p.caption_entities=m.caption_entities}
  return p
}
export async function sendPromotionDestination({token,chatId,message,fetchImpl=globalThis.fetch}){
  if(typeof token!=='string'||!/^\d+:[A-Za-z0-9_-]+$/.test(token)||typeof chatId!=='string'||!/^-[1-9]\d{0,15}$/.test(chatId)||!Number.isSafeInteger(Number(chatId)))throw bad()
  let method,payload
  const album=Array.isArray(message?.media)
  if(album){
    if(message.media.length<3||message.media.length>5)throw bad()
    const media=message.media.map((m,i)=>{if(m?.type!=='photo'||(i>0&&(m.caption!==undefined||m.caption_entities!==undefined)))throw bad();return {type:'photo',media:photo(m.media),...(i===0?caption(m):{}),...(m.has_spoiler===true?{has_spoiler:true}:{})}})
    if(new Set(media.map(m=>m.media)).size!==media.length)throw bad()
    method='sendMediaGroup';payload={media}
  }else{
    method='sendPhoto';payload={photo:photo(message?.photo),...caption(message)}
    if(message.has_spoiler===true)payload.has_spoiler=true
    if(message.reply_markup?.inline_keyboard?.length)payload.reply_markup=message.reply_markup
  }
  let r,data
  try{r=await fetchImpl(`https://api.telegram.org/bot${token}/${method}`,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:chatId,...payload}),redirect:'error',cache:'no-store',signal:AbortSignal.timeout(15000)});data=await r.json()}catch{throw unknown()}
  if(!r.ok||data?.ok!==true){
    const status=Number(data?.error_code||r.status)||null,delay=Number(data?.parameters?.retry_after)
    throw new DestinationDeliveryError('DELIVERY_PROVIDER_REJECTED',{status,retryAfter:Number.isFinite(delay)&&delay>0?delay:null,uncertain:!status||status>=500||status<400})
  }
  const rows=album?data.result:[data.result]
  const group=album?rows?.[0]?.media_group_id:null
  if(!Array.isArray(rows)||rows.length!==(album?message.media.length:1)||rows.some(x=>!validMessageId(x?.message_id)||String(x.chat?.id)!==chatId||(album&&x.media_group_id!==group))||new Set(rows.map(x=>x.message_id)).size!==rows.length||(album&&(typeof group!=='string'||!group||group.length>200)))throw unknown()
  return {chatId,messageId:rows[0].message_id,messageIds:rows.map(x=>x.message_id),mediaGroupId:group}
}
