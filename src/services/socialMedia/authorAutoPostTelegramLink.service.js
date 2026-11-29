import {autoPostError} from './authorAutoPostRpc.service.js'
import {telegramTokenValid,telegramChatValid} from './authorAutoPostTelegramTransport.service.js'
export function createAuthorAutoPostTelegramLink({connections,verify}={}){
 if(typeof connections?.access!=='function'||typeof connections?.save!=='function'||typeof verify!=='function')throw new TypeError('AUTHOR_AUTO_POST_TELEGRAM_LINK_DEPENDENCIES')
 return {async connect(actor,{token,chatId}={}){
  if(!telegramTokenValid(token)||!telegramChatValid(chatId))throw autoPostError('TELEGRAM_INPUT_INVALID')
  const context=await connections.access(actor,'telegram')
  let result
  try{result=await verify({token,chatId})}catch(error){
   const code=typeof error?.code==='string'&&/^AUTHOR_AUTO_POST_TELEGRAM_[A-Z0-9_]{1,70}$/.test(error.code)?error.code.slice('AUTHOR_AUTO_POST_'.length):'TELEGRAM_VERIFICATION_FAILED'
   throw autoPostError(code,422)
  }
  if(result?.platform!=='telegram'||result.externalId!==chatId)throw autoPostError('TELEGRAM_VERIFICATION_FAILED',422)
  return connections.save(context,{platform:'telegram',externalId:chatId,displayName:result.displayName,token,expiresAt:null})
 }}
}
