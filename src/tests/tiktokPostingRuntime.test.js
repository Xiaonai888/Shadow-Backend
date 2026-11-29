import test from 'node:test'
import assert from 'node:assert/strict'
import {tikTokPostingRuntimeEnabled} from '../services/socialMedia/tiktokPostingRuntimeConfig.service.js'
import {createTikTokPostingCredentials} from '../services/socialMedia/tiktokPostingCredentials.service.js'
import {createTikTokPostingRuntime} from '../services/socialMedia/tiktokPostingRuntime.service.js'
import {createTikTokPostingIntegration} from '../services/socialMedia/tiktokPostingIntegration.service.js'
const env={SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED:'true',SOCIAL_TIKTOK_REFRESH_ENABLED:'true',SOCIAL_TIKTOK_OAUTH_ENABLED:'true',SOCIAL_OAUTH_ADMIN_ENABLED:'true',SOCIAL_PROMOTION_ADMIN_ENABLED:'true',SOCIAL_TIKTOK_CLIENT_KEY:'client',SOCIAL_TIKTOK_CLIENT_SECRET:'secret',SOCIAL_MEDIA_TOKEN_KEY:'a'.repeat(64),SOCIAL_TIKTOK_OAUTH_REDIRECT_URI:'https://admin.example.com/callback',R2_PUBLIC_URL:'https://media.example.com'}
const id='12345678-1234-1234-1234-123456789abc',now=Date.parse('2026-11-29T12:00:00Z'),clock=()=>now,date=new Date(now+3600000).toISOString()
const row={id,client_key:'client',external_id:'external',promotion_language:'km',refresh_state:'ready',token_ciphertext:'cipher',token_expires_at:date,refresh_expires_at:date}
const token={accessToken:'access',refreshToken:'refresh',scope:'user.info.basic,video.upload',expiresAt:date,refreshExpiresAt:date}
const job={account_id:id,source:'promotion',language:'km',phase:'upload'}
function fixture({record=row,credentials=token,error=null,settings=env}={}){
  const filters=[];const db={from(table){assert.equal(table,'social_tiktok_admin_connections');return {select(){return this},eq(k,v){filters.push([k,v]);return this},async maybeSingle(){return {data:record,error}}}}}
  return {filters,load:createTikTokPostingCredentials({db,clientKey:()=> 'client',decrypt:()=>credentials,env:settings,clock})}
}
test('runtime opt in and refresh required',()=>{assert.equal(tikTokPostingRuntimeEnabled(env),true);assert.equal(tikTokPostingRuntimeEnabled({...env,SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED:'false'}),false);assert.equal(tikTokPostingRuntimeEnabled({...env,SOCIAL_TIKTOK_REFRESH_ENABLED:'false'}),false);assert.equal(tikTokPostingRuntimeEnabled({...env,R2_PUBLIC_URL:'http://media.example.com'}),false)})
test('credentials scoped to client and account, refresh token never returned',async()=>{const f=fixture();assert.deepEqual(await f.load(job),{accessToken:'access',expiresAt:date,scope:token.scope});assert.deepEqual(f.filters,[['id',id],['client_key','client']])})
test('basic only cannot upload',async()=>assert.rejects(fixture({credentials:{...token,scope:'user.info.basic'}}).load(job),{code:'SOCIAL_TIKTOK_DRAFT_SCOPE_REQUIRED'}))
test('wrong language cancels upload but not status polling',async()=>{const f=fixture({record:{...row,promotion_language:'en'}});assert.equal(await f.load(job),null);assert.equal((await f.load({...job,phase:'status'})).accessToken,'access')})
test('expired account or refreshing account unavailable',async()=>{assert.equal(await fixture({record:{...row,refresh_state:'refreshing'}}).load(job),null);assert.equal(await fixture({record:{...row,token_expires_at:new Date(now).toISOString()}}).load(job),null)})
test('missing account not used',async()=>assert.equal(await fixture({record:null}).load(job),null))
test('database errors sanitized',async()=>assert.rejects(fixture({error:{message:'secret'}}).load(job),{code:'SOCIAL_TIKTOK_CREDENTIAL_DATABASE_FAILED'}))
function runtimeFixture(settings=env,runWorker=async()=>({state:'idle'})){
  const timers=[],errors=[];let init=0
  const runtime=createTikTokPostingRuntime({env:settings,initialize:async()=>{init++;return {runWorker}},setTimer:(fn,delay)=>{const timer={fn,delay,cancelled:false};timers.push(timer);return timer},clearTimer:t=>{t.cancelled=true},onError:e=>errors.push(e)})
  return {runtime,timers,errors,count:()=>init}
}
test('disabled runtime creates no timer or integration',async()=>{const f=runtimeFixture({...env,SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED:'false'});assert.equal(f.runtime.start(),false);assert.equal((await f.runtime.tick()).state,'disabled');assert.equal(f.count(),0);assert.equal(f.timers.length,0)})
test('idle interval and wake reuse same integration',async()=>{const f=runtimeFixture();assert.equal(f.runtime.start(),true);assert.equal(f.runtime.start(),false);await f.runtime.tick();assert.equal(f.timers.at(-1).delay,120000);assert.equal(f.runtime.wake(),true);assert.equal(f.timers.at(-1).delay,1000);await f.runtime.tick();assert.equal(f.count(),1);f.runtime.stop();assert.equal(f.timers.at(-1).cancelled,true)})
test('error backoff and sanitized report',async()=>{const f=runtimeFixture(env,async()=>{throw Error('secret')});f.runtime.start();assert.equal((await f.runtime.tick()).state,'failed');assert.equal(f.timers.at(-1).delay,60000);assert.deepEqual(f.errors,[{code:'SOCIAL_TIKTOK_POST_RUNTIME_FAILED'}]);await f.runtime.tick();assert.equal(f.timers.at(-1).delay,120000);f.runtime.stop()})
test('concurrent tick cannot run worker twice',async()=>{let release,calls=0;const f=runtimeFixture(env,async()=>{calls++;await new Promise(resolve=>{release=resolve});return {state:'idle'}});f.runtime.start();const first=f.runtime.tick();while(!release)await Promise.resolve();assert.equal((await f.runtime.tick()).state,'busy');release();await first;assert.equal(calls,1);f.runtime.stop()})
test('integration disabled before database or provider calls',async()=>{const integration=await createTikTokPostingIntegration({db:{from(){assert.fail('database')},rpc(){assert.fail('rpc')}},decrypt(){assert.fail('decrypt')},env:{...env,SOCIAL_TIKTOK_DRAFT_UPLOAD_ENABLED:'false'},clock,loadPromotionPost:async()=>null,fetchImpl:async()=>assert.fail('provider')});assert.deepEqual(integration.capabilities(),{draftRuntimeEnabled:false,autoPostAvailable:false});assert.equal((await integration.runWorker()).state,'disabled');await assert.rejects(integration.approve({}),{code:'SOCIAL_TIKTOK_DRAFT_DISABLED'})})
