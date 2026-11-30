import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createAuthorAutoPostManagedTelegram} from '../src/services/socialMedia/authorAutoPostManagedTelegram.service.js'
import {createAuthorAutoPostManagedTelegramStore} from '../src/services/socialMedia/authorAutoPostManagedTelegramStore.service.js'

const token='123456:abcdefghijklmnopqrstuvwxyz123456'
const ctx={authorId:'11111111-1111-1111-1111-111111111111',userId:'22222222-2222-2222-2222-222222222222',sessionHash:'a'.repeat(64)}
const fail=code=>Object.assign(new Error(code),{code})
function fixture({userAdmin=true,botAdmin=true,chatType='channel',premium=true}={}){
 let row,encrypted,permission=userAdmin
 const calls=[]
 const store={
  issue:async(c,hash,id)=>{row={phase:'pending',challenge_hash:hash,request_id:id,expires_at:'2030-01-01T00:00:00Z'};return row},
  bind:async(hash,user)=>{if(row?.challenge_hash!==hash||row.telegram_user_id&&row.telegram_user_id!==user)throw fail('AUTHOR_AUTO_POST_NOT_FOUND');row={...row,phase:'bound',telegram_user_id:user};return row},
  lookup:async(id,user)=>{if(!row||row.telegram_user_id!==user||![row.request_id,row.request_id+1].includes(id))throw fail('AUTHOR_AUTO_POST_NOT_FOUND');return row},
  ready:async(id,user,hash,chat,name)=>{row={...row,phase:'ready',chat_id:chat,chat_name:name};return row},
  status:async()=>{if(!row)throw fail('AUTHOR_AUTO_POST_NOT_FOUND');return row},
  confirm:async(c,r,name,cipher)=>{assert.equal(r.chat_id,row.chat_id);assert.equal(cipher,'cipher');row={...row,phase:'connected',chat_name:name,connection_id:'connection-id'};return row},
  cancel:async()=>{row=null}
 }
 const request=async input=>{assert.equal(input.token,token);calls.push(input);const {method,body}=input;if(method==='getMe')return {id:123456,is_bot:true,username:'ShadowAuthorBot'};if(method==='getChat')return {id:Number(body.chat_id),type:chatType,title:'Author channel'};if(method==='getChatMember'){const bot=body.user_id===123456;const admin=bot?botAdmin:permission;return {user:{id:body.user_id,is_bot:bot},status:admin?'administrator':'member',can_post_messages:admin}};return {message_id:1}}
 const connections={access:async()=>{if(!premium)throw fail('AUTHOR_AUTO_POST_PREMIUM_REQUIRED');return ctx}}
 const vault={encrypt:(value,context)=>{encrypted={value,context};return 'cipher'}}
 const service=createAuthorAutoPostManagedTelegram({store,request,connections,vault,env:{SOCIAL_AUTHOR_TELEGRAM_BOT_TOKEN:token}})
 const message=(fields,id=42,type='private')=>({message:{chat:{id,type},from:{id,is_bot:false},...fields}})
 async function begin(){const result=await service.start({});const challenge=new URL(result.authorizationUrl).searchParams.get('start');await service.handleVerifiedUpdate(message({text:'/start '+challenge}));return {result,challenge}}
 const share=(id=42,requestId=row.request_id)=>service.handleVerifiedUpdate(message({chat_shared:{request_id:requestId,chat_id:-100123}},id))
 return {service,store,calls,begin,share,message,request,get row(){return row},get encrypted(){return encrypted},revoke:()=>{permission=false}}
}
test('start returns official links and only hashed challenge is persisted',async()=>{const f=fixture();const result=await f.service.start({});const u=new URL(result.authorizationUrl);assert.equal(u.origin,'https://t.me');assert.equal(u.pathname,'/ShadowAuthorBot');const s=u.searchParams.get('start');assert.equal(s.length,43);assert.equal(f.row.challenge_hash,createHash('sha256').update(s).digest('hex'));assert.equal(result.appUrl,`tg://resolve?domain=ShadowAuthorBot&start=${s}`);assert.ok(!JSON.stringify(result).includes(token))})
test('connect channel through verified share and explicit author confirmation',async()=>{const f=fixture();await f.begin();const keyboard=f.calls.find(x=>x.method==='sendMessage').body.reply_markup.keyboard;assert.equal(keyboard[0][0].request_chat.chat_is_channel,true);assert.equal(keyboard[1][0].request_chat.chat_is_channel,false);assert.equal(keyboard[0][0].request_chat.bot_administrator_rights.can_post_messages,true);await f.share();assert.equal((await f.service.status({})).phase,'ready');assert.equal(f.encrypted,undefined);const result=await f.service.confirm({});assert.equal(result.phase,'connected');assert.equal(f.encrypted.value,token);assert.equal(f.encrypted.context.externalId,'-100123');assert.ok(!JSON.stringify(result).includes(token));assert.equal((await f.service.confirm({})).connectionId,'connection-id')})
test('group selection uses odd request id',async()=>{const f=fixture({chatType:'supergroup'});await f.begin();assert.equal((await f.share(42,f.row.request_id)).handled,false);await f.share(42,f.row.request_id+1);assert.equal((await f.service.status({})).phase,'ready')})
test('a different Telegram user cannot use the selection request',async()=>{const f=fixture();await f.begin();assert.equal((await f.share(43)).handled,false);assert.equal(f.row.phase,'bound')})
test('ignores non-private update and unrelated messages',async()=>{const f=fixture();assert.equal((await f.service.handleVerifiedUpdate(f.message({text:'/start '+'x'.repeat(43)},42,'group'))).handled,false);assert.equal((await f.service.handleVerifiedUpdate(f.message({text:'hello'}))).handled,false);assert.equal(f.calls.length,0)})
for(const condition of ['userAdmin','botAdmin'])test(`rejects missing ${condition} permission`,async()=>{const f=fixture({[condition]:false});await f.begin();await f.share();assert.equal(f.row.phase,'bound');assert.match(f.calls.at(-1).body.text,/could not verify/);await assert.rejects(()=>f.service.confirm({}),{code:'AUTHOR_AUTO_POST_CONFLICT'})})
test('rechecks posting permission at confirmation',async()=>{const f=fixture();await f.begin();await f.share();f.revoke();await assert.rejects(()=>f.service.confirm({}),{code:'AUTHOR_AUTO_POST_TELEGRAM_PERMISSION_REQUIRED'});assert.equal(f.encrypted,undefined)})
test('premium guard blocks issue without calling Telegram',async()=>{const f=fixture({premium:false});await assert.rejects(()=>f.service.start({}),{code:'AUTHOR_AUTO_POST_PREMIUM_REQUIRED'});assert.equal(f.calls.length,0)})
test('cancellation clears session',async()=>{const f=fixture();await f.begin();await f.service.cancel({});assert.equal((await f.service.status({})).phase,'expired')})
test('RPC store sends author and session scope to confirm',async()=>{let seen;const store=createAuthorAutoPostManagedTelegramStore({rpc:async(name,args)=>{seen={name,args};return {data:{state:'ok'}}}});await store.confirm(ctx,{challenge_hash:'b'.repeat(64),chat_id:'-100123',telegram_user_id:'42'},'Channel','cipher');assert.deepEqual(seen,{name:'author_auto_post_telegram_link_v1',args:{p_action:'confirm',p_author:ctx.authorId,p_user:ctx.userId,p_session:ctx.sessionHash,p_hash:'b'.repeat(64),p_chat:'-100123',p_tg_user:'42',p_name:'Channel',p_cipher:'cipher'}})})
