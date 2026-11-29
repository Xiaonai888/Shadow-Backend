import {authorTelegramError,telegramChatValid,telegramTokenValid} from './authorAutoPostTelegramTransport.service.js'
export function createAuthorTelegramConnectionVerifier({request}={}){
 if(typeof request!=='function')throw new TypeError('AUTHOR_AUTO_POST_TELEGRAM_DEPENDENCIES')
 return async function verify({token,chatId}={}){
  if(!telegramTokenValid(token)||!telegramChatValid(chatId))throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_INPUT_INVALID')
  const bot=await request({token,method:'getMe'})
  if(bot?.is_bot!==true||!Number.isSafeInteger(bot.id)||bot.id<=0)throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_BOT_INVALID')
  const chat=await request({token,method:'getChat',body:{chat_id:chatId}})
  if(String(chat?.id)!==chatId||!['channel','group','supergroup'].includes(chat.type)||typeof chat.title!=='string'||!chat.title.trim()||chat.title.length>300)throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_CHAT_INVALID')
  const member=await request({token,method:'getChatMember',body:{chat_id:chatId,user_id:bot.id}})
  if(member?.user?.id!==bot.id||!['creator','administrator'].includes(member.status)||(chat.type==='channel'&&member.status!=='creator'&&member.can_post_messages!==true))throw authorTelegramError('AUTHOR_AUTO_POST_TELEGRAM_PERMISSION_REQUIRED')
  return {platform:'telegram',externalId:chatId,displayName:chat.title.trim(),botId:String(bot.id)}
 }
}
