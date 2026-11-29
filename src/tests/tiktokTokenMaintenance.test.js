import test from 'node:test'
import assert from 'node:assert/strict'
import {createTikTokTokenMaintenance} from '../services/socialMedia/tiktokTokenMaintenance.service.js'
import {createTikTokTokenRuntime,tiktokTokenRuntimeEnabled} from '../services/socialMedia/tiktokTokenRuntime.service.js'
const now=Date.parse('2026-11-29T00:00:00Z'),clock=()=>now
const later=new Date(now+7200000).toISOString(),lease=new Date(now+300000).toISOString()
const row={id:'11111111-1111-4111-8111-111111111111',external_id:'user_a',token_ciphertext:'tt1.abc.def.old',refresh_lease_id:'22222222-2222-4222-8222-222222222222',refresh_lease_until:lease}
const fresh={externalId:'user_a',accessToken:'new-access',refreshToken:'new-refresh',expiresAt:later,refreshExpiresAt:later,scope:'user.info.basic'}
function setup({rows=[row],refresh=async()=>fresh,finish=true,decrypt=()=>({refreshToken:'old-refresh',refreshExpiresAt:later}),encrypt=()=> 'tt1.abc.def.new'}={}){
  const calls=[],reports=[],requests=[],pending=[...rows]
  const db={async rpc(name,args){calls.push({name,args});if(name.endsWith('claim_v13'))return {data:pending.length?[pending.shift()]:[]};if(finish==='error')return {error:{code:'bad'}};return {data:finish}}}
  const service=createTikTokTokenMaintenance({db,oauth:{async refresh(args){requests.push(args);return refresh(args)}},clientKey:()=> 'client_key',encrypt,decrypt,clock,onError:e=>reports.push(e)})
  return {service,calls,reports,requests}
}
test('refresh saves rotated encrypted tokens using the lease',async()=>{const {service,calls,requests}=setup();const r=await service.run();assert.equal(r.refreshed,1);assert.equal(requests[0].refreshToken,'old-refresh');assert.equal(calls[1].args.p_cipher,'tt1.abc.def.new');assert.equal(calls[1].args.p_lease,row.refresh_lease_id);assert.equal(calls[1].args.p_reauth,false);assert.ok(!JSON.stringify(calls).includes('new-refresh'))})
test('empty queue does not contact provider',async()=>{const {service,requests}=setup({rows:[]});assert.equal((await service.run()).claimed,0);assert.equal(requests.length,0)})
test('ambiguous refresh failure marks reauth and never retries',async()=>{const {service,calls,requests,reports}=setup({refresh:async()=>{throw Error('secret')}});assert.equal((await service.run()).reauth,1);assert.equal(requests.length,1);assert.equal(calls[1].args.p_reauth,true);assert.equal(calls[1].args.p_cipher,null);assert.ok(!JSON.stringify(reports).includes('secret'))})
test('invalid account from refresh cannot overwrite original credentials',async()=>{const {service,calls}=setup({refresh:async()=>({...fresh,externalId:'other'})});assert.equal((await service.run()).reauth,1);assert.equal(calls[1].args.p_cipher,null)})
test('expired refresh token requires reauth without provider request',async()=>{const {service,requests}=setup({decrypt:()=>({refreshToken:'old',refreshExpiresAt:new Date(now-1).toISOString()})});assert.equal((await service.run()).reauth,1);assert.equal(requests.length,0)})
test('stale lease cannot overwrite account after disconnect or reconnect',async()=>{const {service}=setup({finish:false});const r=await service.run();assert.equal(r.stale,1);assert.equal(r.refreshed,0)})
test('database failure after rotation stops batch and never retries provider',async()=>{const {service,requests,calls}=setup({rows:[row,row],finish:'error'});assert.equal((await service.run()).failed,1);assert.equal(requests.length,1);assert.equal(calls.length,2)})
test('claims at most three rows per tick',async()=>{const {service,requests}=setup({rows:[row,row,row,row]});assert.equal((await service.run()).refreshed,3);assert.equal(requests.length,3)})
test('invalid claim rejected before provider call',async()=>{const {service,requests}=setup({rows:[{...row,refresh_lease_until:'invalid'}]});await assert.rejects(service.run(),/SOCIAL_TIKTOK_REFRESH_DATABASE_FAILED/);assert.equal(requests.length,0)})
test('concurrent runs never refresh twice',async()=>{let release;const gate=new Promise(r=>{release=r});const {service}=setup({refresh:async()=>{await gate;return fresh}});const run=service.run();assert.deepEqual(await service.run(),{state:'busy'});release();assert.equal((await run).refreshed,1)})
const env={SOCIAL_TIKTOK_REFRESH_ENABLED:'true',SOCIAL_TIKTOK_OAUTH_ENABLED:'true',SOCIAL_OAUTH_ADMIN_ENABLED:'true',SOCIAL_PROMOTION_ADMIN_ENABLED:'true',SOCIAL_TIKTOK_CLIENT_KEY:'client',SOCIAL_TIKTOK_CLIENT_SECRET:'secret',SOCIAL_MEDIA_TOKEN_KEY:'ab'.repeat(32),SOCIAL_TIKTOK_OAUTH_REDIRECT_URI:'https://admin.shadow.com/oauth/tiktok'}
test('runtime disabled by default and validates config',()=>{assert.equal(tiktokTokenRuntimeEnabled({}),false);assert.equal(tiktokTokenRuntimeEnabled(env),true);assert.equal(tiktokTokenRuntimeEnabled({...env,SOCIAL_TIKTOK_REFRESH_ENABLED:'false'}),false)})
test('runtime schedules only one timer and stops cleanly',async()=>{const timers=[],cleared=[];let runs=0;const runtime=createTikTokTokenRuntime({env,initialize:async()=>({run:async()=>{runs++;return {state:'ok'}}}),setTimer:(fn,delay)=>{const t={fn,delay};timers.push(t);return t},clearTimer:t=>cleared.push(t)});assert.equal(runtime.start(),true);assert.equal(runtime.start(),false);assert.equal(timers[0].delay,60000);await timers[0].fn();assert.equal(runs,1);assert.equal(timers[1].delay,600000);runtime.stop();assert.equal(cleared[0],timers[1]);await timers[1].fn();assert.equal(runs,1)})
