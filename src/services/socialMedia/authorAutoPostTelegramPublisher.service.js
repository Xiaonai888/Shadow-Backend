import {authorTelegramError,telegramChatValid,telegramTokenValid} from './authorAutoPostTelegramTransport.service.js'
const fail=code=>{throw authorTelegramError(code)}
const messageId=v=>Number.isSafeInteger(v)&&v>0
function mediaUrl(value){try{const u=new URL(value);if(typeof value!=='string'||value.length>4096||u.protocol!=='https:'||u.username||u.password||u.port||u.hash)throw new Error();return u.href}catch{fail('AUTHOR_AUTO_POST_TELEGRAM_MEDIA_INVALID')}}
export function createAuthorTelegramPublisher({request}={}){
 if(typeof request!=='function')throw new TypeError('AUTHOR_AUTO_POST_TELEGRAM_DEPENDENCIES')
 return async function publish({target,post,token,check}={}){
  if(target?.platform!=='telegram'||!telegramChatValid(target.external_id)||!telegramTokenValid(token)||typeof check!=='function'||typeof post?.caption!=='string'||!post.caption.trim()||!Array.isArray(post.photos))fail('AUTHOR_AUTO_POST_TELEGRAM_INPUT_INVALID')
  const caption=post.caption,chat_id=target.external_id,photos=post.photos.map(mediaUrl)
  if(photos.length>10||new Set(photos).size!==photos.length)fail('AUTHOR_AUTO_POST_TELEGRAM_MEDIA_LIMIT')
  if(caption.length>(photos.length?1024:4096))fail('AUTHOR_AUTO_POST_TELEGRAM_CAPTION_LIMIT')
  const method=photos.length===0?'sendMessage':photos.length===1?'sendPhoto':'sendMediaGroup'
  const body=photos.length===0?{chat_id,text:caption,link_preview_options:{is_disabled:true}}:photos.length===1?{chat_id,photo:photos[0],caption}:{chat_id,media:photos.map((media,i)=>({type:'photo',media,...(i===0?{caption}:{})}))}
  await check()
  const data=await request({token,method,body})
  const rows=photos.length>1?data:[data]
  if(!Array.isArray(rows)||rows.length!==(photos.length>1?photos.length:1)||rows.some(x=>!messageId(x?.message_id)||String(x?.chat?.id)!==chat_id)||new Set(rows.map(x=>x.message_id)).size!==rows.length)throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_OUTCOME_UNKNOWN',false)
  return {state:'published',postId:`${chat_id}:${rows[0].message_id}`}
 }
}
