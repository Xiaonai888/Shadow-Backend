import test from 'node:test'
import assert from 'node:assert/strict'
import {createHash} from 'node:crypto'
import {createAuthorAutoPostManagedTelegram} from '../src/services/socialMedia/authorAutoPostManagedTelegram.service.js'

const token='123456:abcdefghijklmnopqrstuvwxyz123456'
const ctx={authorId:'11111111-1111-4111-8111-111111111111',userId:'22222222-2222-4222-8222-222222222222',sessionHash:'a'.repeat(64)}
const digest=v=>createHash('sha256').update(v).digest('hex')
const missing=()=>Object.assign(new Error('not found'),{code:'AUTHOR_AUTO_POST_NOT_FOUND'})
function fixture({type='supergroup',userAdmin=true,botAdmin=true}={}){
 let row,permission=userAdmin
 const calls=[]
 const store={
  async issue(c,hash,id){assert.equal(c,ctx);return row={phase:'pending',challenge_hash:hash,request_id:id,expires_at:'2030-01-01T00:00:00Z'}},
  async bind(hash,user){if(row?.challenge_hash!==hash||row.telegram_user_id&&row.telegram_user_id!==user)throw missing();return row={...row,phase:'bound',telegram_user_id:user}},
  async lookup(id,user){if(!row||row.telegram_user_id!==user||![row.request_id,row.request_id+1].includes(id))throw missing();return row},
  async ready(id,user,hash,chat,name){assert.equal(hash,row.challenge_hash);assert.equal(user,row.telegram_user_id);return row={...row,phase:'ready',chat_id:chat,chat_name:name}},
  async status(){if(!row)throw missing();return row},
  async confirm(c,r,name,cipher){assert.equal(c,ctx);assert.equal(r.chat_id,row.chat_id);assert.equal(cipher,'encrypted');return row={...row,phase:'connected',connection_id:'connection-id'}},
  async cancel(){row=null}
 }
 const request=async input=>{assert.equal(input.token,token);calls.push(input);const {method,body}=input;if(method==='getMe')return {id:123456,is_bot:true,username:'ShadowAuthorBot'};if(method==='getChat')return {id:Number(body.chat_id),type,title:'Destination'};if(method==='getChatMember'){const bot=body.user_id===123456,admin=bot?botAdmin:permission;return {user:{id:body.user_id,is_bot:bot},status:admin?'administrator':'member',can_post_messages:admin}};return {message_id:1}}
 const service=createAuthorAutoPostManagedTelegram({store,connections:{access:async()=>ctx},vault:{encrypt:()=> 'encrypted'},request,env:{SOCIAL_AUTHOR_TELEGRAM_BOT_TOKEN:token}})
 const group=(challenge,extra={})=>({message:{chat:{id:-100123,type:'supergroup'},from:{id:42,is_bot:false},text:`/start@ShadowAuthorBot ${challenge}`,...extra}})
 const privateMessage=fields=>({message:{chat:{id:42,type:'private'},from:{id:42,is_bot:false},...fields}})
 return {service,calls,group,privateMessage,get row(){return row},revoke(){permission=false}}
}
test('group opens native group chooser link; verifies admin and requires confirmation',async()=>{const f=fixture();const r=await f.service.start({},'group');const u=new URL(r.authorizationUrl);const c=u.searchParams.get('startgroup');assert.equal(u.origin,'https://t.me');assert.equal(u.searchParams.get('admin'),'manage_chat');assert.equal(c.length,43);assert.equal(digest(c),f.row.challenge_hash);assert.equal((await f.service.handleVerifiedUpdate(f.group(c))).handled,true);assert.equal((await f.service.status({})).phase,'ready');assert.equal((await f.service.confirm({})).phase,'connected')})
test('group rejects non-admin and anonymous sender',async()=>{const f=fixture({userAdmin:false});const u=new URL((await f.service.start({},'group')).authorizationUrl);const c=u.searchParams.get('startgroup');assert.equal((await f.service.handleVerifiedUpdate(f.group(c))).handled,false);assert.equal((await f.service.handleVerifiedUpdate(f.group(c,{sender_chat:{id:-100123}}))).handled,false);assert.equal(f.row.phase,'pending')})
test('group rechecks user permission on confirmation',async()=>{const f=fixture();const c=new URL((await f.service.start({},'group')).authorizationUrl).searchParams.get('startgroup');await f.service.handleVerifiedUpdate(f.group(c));f.revoke();await assert.rejects(f.service.confirm({}),{code:'AUTHOR_AUTO_POST_TELEGRAM_PERMISSION_REQUIRED'})})
test('channel deep link opens bot and offers only channel chooser',async()=>{const f=fixture({type:'channel'});const r=await f.service.start({},'channel');const u=new URL(r.authorizationUrl);const c=u.searchParams.get('start');assert.equal(c.length,43);assert.equal(u.searchParams.has('startgroup'),false);await f.service.handleVerifiedUpdate(f.privateMessage({text:`/start ${c}`}));const k=f.calls.find(x=>x.method==='sendMessage').body.reply_markup.keyboard;assert.equal(k.length,1);assert.equal(k[0][0].request_chat.chat_is_channel,true);assert.equal(k[0][0].request_chat.bot_administrator_rights.can_post_messages,true);assert.equal((await f.service.handleVerifiedUpdate(f.privateMessage({chat_shared:{request_id:f.row.request_id+1,chat_id:-100123}}))).handled,false);await f.service.handleVerifiedUpdate(f.privateMessage({chat_shared:{request_id:f.row.request_id,chat_id:-100123}}));assert.equal((await f.service.status({})).phase,'ready');assert.equal((await f.service.confirm({})).phase,'connected')})
test('reject invalid connection type before Telegram request',async()=>{const f=fixture();await assert.rejects(f.service.start({},'other'));assert.equal(f.calls.length,0)})
