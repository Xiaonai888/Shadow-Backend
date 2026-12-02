import {createHash,randomBytes,randomInt} from 'node:crypto'
import {autoPostError} from './authorAutoPostRpc.service.js'
import {telegramTokenValid,telegramChatValid} from './authorAutoPostTelegramTransport.service.js'

const digest=v=>createHash('sha256').update(v).digest('hex')
const human=m=>m?.from?.is_bot===false&&!m.sender_chat&&Number.isSafeInteger(m.from.id)&&m.from.id>0?String(m.from.id):null
const privateUser=m=>m?.chat?.type==='private'&&m.chat.id===m.from?.id?human(m):null
const memberAdmin=m=>m?.status==='creator'||m?.status==='administrator'
const notFound=e=>e?.code==='AUTHOR_AUTO_POST_NOT_FOUND'
const ignored=e=>notFound(e)||e?.code==='AUTHOR_AUTO_POST_CONFLICT'
const rights=channel=>({is_anonymous:false,can_manage_chat:true,can_delete_messages:false,can_manage_video_chats:false,can_restrict_members:false,can_promote_members:false,can_change_info:false,can_invite_users:false,can_post_stories:false,can_edit_stories:false,can_delete_stories:false,...(channel?{can_post_messages:true}:{can_pin_messages:false,can_manage_topics:false})})
const publicStatus=r=>({phase:r.phase,expiresAt:r.expires_at,displayName:r.chat_name??null,connectionId:r.connection_id??null})
const permissionError=e=>['AUTHOR_AUTO_POST_TELEGRAM_PERMISSION_REQUIRED','AUTHOR_AUTO_POST_TELEGRAM_CHAT_INVALID','AUTHOR_AUTO_POST_TELEGRAM_ACCESS_DENIED','AUTHOR_AUTO_POST_TELEGRAM_REJECTED'].includes(e?.code)
// Two-character version marker plus 41 random URL-safe characters (246 bits).
const challengeFor=kind=>({group:'g2',channel:'c2',legacy:'l2'}[kind])+randomBytes(31).toString('base64url').slice(0,41)
const kindOf=challenge=>challenge.startsWith('g2')?'group':challenge.startsWith('c2')?'channel':'legacy'

export function createAuthorAutoPostManagedTelegram({store,connections,vault,request,env=process.env,clock=Date.now}={}){
 if(![store?.issue,store?.bind,store?.lookup,store?.ready,store?.status,store?.confirm,store?.cancel,connections?.access,vault?.encrypt,request,clock].every(f=>typeof f==='function'))throw new TypeError('AUTHOR_AUTO_POST_TELEGRAM_LINK_DEPENDENCIES')
 let identity=null,identityPromise=null
 function token(){const value=env.SOCIAL_AUTHOR_TELEGRAM_BOT_TOKEN;if(!telegramTokenValid(value))throw autoPostError('TELEGRAM_CONFIG_REQUIRED',503);return value}
 const call=(method,body={})=>request({token:token(),method,body})
 async function bot(){
  const current=token(),now=clock()
  if(identity?.token===current&&identity.expires>now)return identity.bot
  if(identityPromise?.token===current)return identityPromise.promise
  const pending={token:current,promise:null}
  pending.promise=Promise.resolve().then(async()=>{
   const b=await request({token:current,method:'getMe',body:{}})
   if(b?.is_bot!==true||!Number.isSafeInteger(b.id)||b.id<=0||typeof b.username!=='string'||!/^[A-Za-z0-9_]{5,32}$/.test(b.username))throw autoPostError('TELEGRAM_BOT_INVALID',503)
   if(token()!==current)throw autoPostError('TELEGRAM_CONFIG_REQUIRED',503)
   identity={token:current,bot:b,expires:clock()+300000}
   return b
  }).finally(()=>{if(identityPromise===pending)identityPromise=null})
  identityPromise=pending
  return pending.promise
 }
 async function verified(chatId,userId){
  if(!telegramChatValid(chatId)||!/^\d+$/.test(userId||'')||!Number.isSafeInteger(Number(userId))||Number(userId)<=0)throw autoPostError('TELEGRAM_INPUT_INVALID')
  const b=await bot()
  const chat=await call('getChat',{chat_id:chatId})
  if(String(chat?.id)!==chatId||!['channel','group','supergroup'].includes(chat.type)||typeof chat.title!=='string'||!chat.title.trim()||chat.title.length>300)throw autoPostError('TELEGRAM_CHAT_INVALID',422)
  const [bm,um]=await Promise.all([call('getChatMember',{chat_id:chatId,user_id:b.id}),call('getChatMember',{chat_id:chatId,user_id:Number(userId)})])
  if(bm?.user?.id!==b.id||!memberAdmin(bm)||(chat.type==='channel'&&bm.status!=='creator'&&bm.can_post_messages!==true)||String(um?.user?.id)!==userId||um.user.is_bot!==false||!memberAdmin(um)||(chat.type==='channel'&&um.status!=='creator'&&um.can_post_messages!==true))throw autoPostError('TELEGRAM_PERMISSION_REQUIRED',403)
  return chat
 }
 const context=actor=>connections.access(actor,'telegram')
 async function send(user,text,markup){return call('sendMessage',{chat_id:Number(user),text,...(markup?{reply_markup:markup}:{})})}
 return {
  async start(actor,kind='legacy'){
   if(!['legacy','group','channel'].includes(kind))throw autoPostError('INVALID')
   const c=await context(actor),b=await bot(),challenge=challengeFor(kind)
   // Reserve the low bits to persist the requested kind without a new session column.
   // request_id is always even; multiples of 4 are channel, 2 mod 4 are legacy/group.
   const requestId=randomInt(1,536870911)*4+(kind==='channel'?0:2)
   const row=await store.issue(c,digest(challenge),requestId)
   const query=kind==='group'?`startgroup=${challenge}&admin=manage_chat`:`start=${challenge}`
   return {phase:row.phase,expiresAt:row.expires_at,authorizationUrl:`https://t.me/${b.username}?${query}`,appUrl:`tg://resolve?domain=${b.username}&${query}`}
  },
  async status(actor){const c=await context(actor);try{return publicStatus(await store.status(c))}catch(e){if(notFound(e))return {phase:'expired'};throw e}},
  async cancel(actor){const c=await context(actor);try{await store.cancel(c)}catch(e){if(!notFound(e))throw e}return {phase:'cancelled'}},
  async confirm(actor){
   const c=await context(actor),r=await store.status(c)
   if(r.phase==='connected')return publicStatus(r)
   if(r.phase!=='ready')throw autoPostError('CONFLICT',409)
   const current=token(),chat=await verified(r.chat_id,r.telegram_user_id)
   if(token()!==current)throw autoPostError('TELEGRAM_CONFIG_REQUIRED',503)
   const cipher=vault.encrypt(current,{ownerType:'author',ownerId:c.authorId,platform:'telegram',externalId:r.chat_id})
   return publicStatus(await store.confirm(c,r,chat.title.trim(),cipher))
  },
  async handleVerifiedUpdate(update){
   const m=update?.message,user=human(m)
   if(!user)return {handled:false}
   const command=typeof m.text==='string'?m.text.match(/^\/start(?:@([A-Za-z0-9_]{5,32}))? ([A-Za-z0-9_-]{43})$/):null
   const challenge=command?.[2]
   if(challenge){
    const kind=kindOf(challenge),isGroup=['group','supergroup'].includes(m.chat?.type)
    if(command[1]&&command[1].toLowerCase()!==(await bot()).username.toLowerCase())return {handled:false}
    if(isGroup){
     if(kind!=='group'||!Number.isSafeInteger(m.chat.id)||m.chat.id>=0)return {handled:false}
     const chatId=String(m.chat.id),hash=digest(challenge)
     // A group start payload is visible to members. Verify the initiating
     // Telegram admin and require the authenticated Shadow user to confirm.
     let chat
     try{chat=await verified(chatId,user)}catch(e){if(permissionError(e))return {handled:false};throw e}
     if(!['group','supergroup'].includes(chat.type))return {handled:false}
     try{
      const row=await store.bind(hash,user)
      if(row.request_id%4!==2)return {handled:false}
      await store.ready(row.request_id+1,user,hash,chatId,chat.title.trim())
     }catch(e){if(ignored(e))return {handled:false};throw e}
     return {handled:true}
    }
    if(kind==='group'||!privateUser(m))return {handled:false}
    let row
    try{row=await store.bind(digest(challenge),user)}catch(e){if(ignored(e))return {handled:false};throw e}
    const choices=kind==='channel'?[true]:[true,false]
    const keyboard=choices.map(channel=>[{text:channel?'Choose Channel':'Choose Group',request_chat:{request_id:row.request_id+(channel?0:1),chat_is_channel:channel,user_administrator_rights:rights(channel),bot_administrator_rights:rights(channel),request_title:true}}])
    await send(user,kind==='channel'?'Choose your channel and allow Shadow to publish. Then return to Shadow.':'Choose a channel or group to connect to Shadow. Then return to Shadow to confirm.',{keyboard,resize_keyboard:true,one_time_keyboard:true})
    return {handled:true}
   }
   if(!privateUser(m))return {handled:false}
   const shared=m.chat_shared
   if(!shared||!Number.isInteger(shared.request_id)||shared.request_id<2||!Number.isSafeInteger(shared.chat_id)||shared.chat_id>=0)return {handled:false}
   let row
   try{row=await store.lookup(shared.request_id,user)}catch(e){if(ignored(e))return {handled:false};throw e}
   if(row.request_id%4===0&&shared.request_id%2!==0)return {handled:false}
   const chatId=String(shared.chat_id)
   if(row.phase==='ready'&&row.chat_id!==chatId)return {handled:false}
   let chat
   try{chat=await verified(chatId,user)}catch(e){if(permissionError(e)){await send(user,'Shadow could not verify posting permission. Check the chat permissions or start a new connection from Shadow.');return {handled:true}}throw e}
   if((shared.request_id%2===0)!==(chat.type==='channel'))return {handled:false}
   try{await store.ready(shared.request_id,user,row.challenge_hash,chatId,chat.title.trim())}catch(e){if(ignored(e))return {handled:false};throw e}
   await send(user,'Selection verified. Return to Shadow to complete your connection.',{remove_keyboard:true})
   return {handled:true}
  }
 }
}
