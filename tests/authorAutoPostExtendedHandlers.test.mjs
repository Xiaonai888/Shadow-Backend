import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostExtendedHandlers} from '../src/routes/authorAutoPostExtendedHandlers.js'
const id='11111111-1111-4111-8111-111111111111'
const base={user:{user_id:id,session_id:'session',device_id:'device'},body:{},params:{platform:'threads'}}
const service={start:async a=>({authorizationUrl:'https://example.com',userId:a.userId}),complete:async()=>({connectionId:id}),select:async()=>({connectionId:id}),connect:async()=>({connectionId:id})}
function handlers(getConsent=()=>null){return createAuthorAutoPostExtendedHandlers({connections:{get:()=>service},getConsent})}
async function invoke(fn,req=base){let status=200,data;const res={status(n){status=n;return this},json(v){data=v;return this}};await fn(req,res);return {status,data}}
test('requires authenticated session',async()=>assert.equal((await invoke(handlers().start,{...base,user:null})).status,401))
test('rejects unsupported platform',async()=>assert.equal((await invoke(handlers().start,{...base,params:{platform:'facebook'}})).status,400))
test('rejects extra identity fields',async()=>assert.equal((await invoke(handlers().start,{...base,body:{authorId:id}})).status,400))
test('uses authenticated user',async()=>assert.equal((await invoke(handlers().start)).data.userId,id))
test('instagram selection envelope',async()=>assert.deepEqual((await invoke(handlers().complete,{...base,params:{platform:'instagram'},body:{state:'s',code:'c'}})).data,{selection:{connectionId:id},ok:true}))
test('telegram uses only allowed input',async()=>assert.equal((await invoke(handlers().telegramConnect,{...base,body:{token:'t',chatId:'-1',owner:id}})).status,400))
test('consent off returns 503',async()=>assert.equal((await invoke(handlers().consentRead,{...base,params:{groupId:id}})).status,503))
test('consent reads for session owner',async()=>{const h=handlers(()=>({read:async(user,group)=>({user,group})}));assert.deepEqual((await invoke(h.consentRead,{...base,params:{groupId:id}})).data,{consent:{user:id,group:id},ok:true})})
test('consent submit rejects extra fields',async()=>assert.equal((await invoke(handlers(()=>({submit:async()=>({})})).consentSubmit,{...base,body:{id,payloadHash:'h',confirmed:true,userId:id}})).status,400))
