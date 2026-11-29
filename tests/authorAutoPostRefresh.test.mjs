import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostTokenVault} from '../src/services/socialMedia/authorAutoPostTokenVault.service.js'
import {createAuthorAutoPostRefreshStore} from '../src/services/socialMedia/authorAutoPostRefreshStore.service.js'
import {createAuthorAutoPostRefreshProviders} from '../src/services/socialMedia/authorAutoPostRefreshProviders.service.js'
import {createAuthorAutoPostRefreshWorker} from '../src/services/socialMedia/authorAutoPostRefreshWorker.service.js'
const id='11111111-1111-4111-8111-111111111111', author='22222222-2222-4222-8222-222222222222', lease='33333333-3333-4333-8333-333333333333'
const now=Date.parse('2026-11-29T00:00:00Z'),vault=createAuthorAutoPostTokenVault({env:{SOCIAL_MEDIA_TOKEN_KEY:'ab'.repeat(32)}})
const ctx=p=>({ownerType:'author',ownerId:author,platform:p,externalId:'12345'})
const row=p=>({state:'claimed',connection_id:id,author_id:author,lease_id:lease,platform:p,external_id:'12345',token_ciphertext:vault.encrypt('old-token',ctx(p)),refresh_ciphertext:p==='tiktok'?vault.encrypt('refresh:old-refresh',ctx(p)):null})
const grant={externalId:'12345',accessToken:'new-token',refreshToken:'new-refresh',expiresAt:new Date(now+86400000).toISOString(),refreshExpiresAt:new Date(now+864000000).toISOString()}
test('threads refresh verifies identity and encrypts token',async()=>{
 const refresh=createAuthorAutoPostRefreshProviders({vault,clock:()=>now,threads:{refreshUserToken:async token=>{assert.equal(token,'old-token');return {token:'new-token',expiresIn:5184000}},verifyAccount:async(token,externalId)=>{assert.equal(token,'new-token');return {externalId}}}})
 const result=await refresh(row('threads'));assert.equal(vault.decrypt(result.cipher,ctx('threads')),'new-token');assert.equal(result.expiresAt,new Date(now+5184000000).toISOString())
})
test('threads wrong identity rejected',async()=>{
 const refresh=createAuthorAutoPostRefreshProviders({vault,clock:()=>now,threads:{refreshUserToken:async()=>({token:'new-token',expiresIn:5184000}),verifyAccount:async()=>({externalId:'999'})}})
 await assert.rejects(refresh(row('threads')),/REFRESH_ACCOUNT_MISMATCH/)
})
test('tiktok rotates both encrypted tokens',async()=>{
 const refresh=createAuthorAutoPostRefreshProviders({vault,clock:()=>now,tiktok:{refresh:async input=>{assert.deepEqual(input,{externalId:'12345',refreshToken:'old-refresh'});return grant}}})
 const result=await refresh(row('tiktok'));assert.equal(vault.decrypt(result.cipher,ctx('tiktok')),'new-token');assert.equal(vault.decrypt(result.refreshCipher,ctx('tiktok')),'refresh:new-refresh')
})
test('invalid refresh token prefix rejected before provider call',async()=>{
 const refresh=createAuthorAutoPostRefreshProviders({vault,clock:()=>now,tiktok:{refresh:async()=>assert.fail('unexpected request')}})
 await assert.rejects(refresh({...row('tiktok'),refresh_ciphertext:vault.encrypt('old-refresh',ctx('tiktok'))}),/REFRESH_TOKEN_INVALID/)
})
test('store handles idle without returning credentials',async()=>{
 const store=createAuthorAutoPostRefreshStore({rpc:async()=>({data:{state:'idle',token_ciphertext:'secret'}})})
 assert.deepEqual(await store.claim(),{state:'idle'})
})
test('store finish passes revision lease and maps conflict',async()=>{
 const store=createAuthorAutoPostRefreshStore({rpc:async(name,args)=>{assert.equal(name,'author_auto_post_refresh_finish_v1');assert.equal(args.p_connection,id);assert.equal(args.p_lease,lease);return {data:{state:'conflict'}}}})
 assert.deepEqual(await store.finish(row('threads'),{reauth:true}),{state:'conflict'})
})
test('worker reports safe error and requests reauth',async()=>{
 let finished,report
 const worker=createAuthorAutoPostRefreshWorker({store:{claim:async()=>row('tiktok'),finish:async(r,v)=>{finished=v;return {state:'reauth_required'}}},refresh:async()=>{throw Object.assign(new Error('secret'),{code:'bad secret'})},onError:v=>{report=v}})
 assert.equal((await worker.run()).state,'reauth_required');assert.deepEqual(finished,{reauth:true});assert.deepEqual(report,{code:'AUTHOR_AUTO_POST_REFRESH_FAILED',connectionId:id})
})
test('worker does not reattempt provider after database finish failure',async()=>{
 let calls=0,finishes=0
 const worker=createAuthorAutoPostRefreshWorker({store:{claim:async()=>row('tiktok'),finish:async()=>{finishes++;throw new Error('db')}},refresh:async()=>{calls++;return {cipher:'encrypted'}}})
 assert.equal((await worker.run()).state,'error');assert.equal(calls,1);assert.equal(finishes,1)
})
test('worker prevents simultaneous local claims',async()=>{
 let release;const gate=new Promise(r=>{release=r})
 const worker=createAuthorAutoPostRefreshWorker({store:{claim:async()=>{await gate;return {state:'idle'}},finish:async()=>assert.fail()},refresh:async()=>assert.fail()})
 const pending=worker.run();assert.equal((await worker.run()).state,'busy');release();assert.equal((await pending).state,'idle')
})
