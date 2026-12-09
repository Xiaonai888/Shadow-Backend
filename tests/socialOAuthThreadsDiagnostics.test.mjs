import test from 'node:test'
import assert from 'node:assert/strict'
import {createThreadsOAuth} from '../src/services/socialMedia/threadsOAuth.service.js'
import {createThreadsGraph,threadsOAuthDiagnostic} from '../src/services/socialMedia/threadsGraphTransport.service.js'
import {createSocialOAuthLinkFlow} from '../src/services/socialMedia/socialOAuthLinkFlow.service.js'
import {createSocialConnectionDiagnostics} from '../src/services/socialMedia/socialConnectionDiagnostics.service.js'
import {SocialOAuthError} from '../src/services/socialMedia/socialOAuthState.service.js'

const id='00000000-0000-4000-8000-000000000001', attempt='00000000-0000-4000-8000-000000000002'
const state='a'.repeat(43), now=Date.parse('2026-12-09T00:00:00Z')
const env={SOCIAL_THREADS_APP_ID:'123',SOCIAL_THREADS_APP_SECRET:'private-app-secret',SOCIAL_THREADS_OAUTH_REDIRECT_URI:'https://api.example.com/api/social-oauth/link/threads'}
const req={admin:{admin_id:'admin-1',has_all_permissions:true,session:{id},device:{id:attempt}},headers:{authorization:'Bearer private-bearer'}}
const expectedStages=['exchange_token','extend_token','verify_permissions','fetch_accounts']
function threadsFixture({rejectAt='',permissions=true,profileId='456',badTrace=false}={}){
  const calls=[]
  const bodies={
    '/oauth/access_token':{access_token:'private-short-token',user_id:'456'},
    '/access_token':{access_token:'private-long-token',expires_in:3600},
    '/debug_token':{data:{is_valid:true,app_id:'123',user_id:'456',scopes:permissions?['threads_basic','threads_content_publish']:['threads_basic']}},
    '/v1.0/me':{id:profileId,username:'sample'}
  }
  const fetchImpl=async url=>{
    const path=new URL(url).pathname; calls.push(path)
    if(path===rejectAt)return {ok:false,status:400,json:async()=>({error:{code:190,error_subcode:463,fbtrace_id:badTrace?'https://example.com/private-token':'SAFE_trace_123',message:'private-provider-message',access_token:'private-leak'}})}
    assert.ok(Object.hasOwn(bodies,path),path)
    return {ok:true,status:200,json:async()=>bodies[path]}
  }
  return {oauth:createThreadsOAuth({env,fetchImpl,clock:()=>now}),fetchImpl,calls}
}
function flowFixture({provider='threads',rejectAt='',permissions=true,diagFails=false,wrongAttempt=false,encryptFails=false,profileId='456',facebookGrant=true}={}){
  const t=threadsFixture({rejectAt,permissions,profileId}),events=[],statuses=[],begins=[],links=[]
  let current='new',staged=[]
  const store={
    async issue(){current='pending';return {id,state}},
    async claim(p,s){if(p!==provider||s!==state||current!=='pending')throw new SocialOAuthError('SOCIAL_LINK_EXPIRED_OR_USED',409);current='exchanging';return id},
    async stage(link,rows){assert.equal(link,id);assert.equal(current,'exchanging');staged=rows;current='review'},
    async fail(){current='failed';return true},
    async cancel(){current='cancelled'}
  }
  const diagnostics={
    async begin(a){if(diagFails)throw Error('private-db-error');begins.push(a);return attempt},
    async attachLink(a,l){links.push([a,l]);return true},
    async findByLink(){if(diagFails)throw Error('private-db-error');return {id:attempt,platform:wrongAttempt?'facebook':provider}},
    async record(a,e){assert.equal(a,attempt);events.push(e);return true},
    async setStatus(a,s){assert.equal(a,attempt);statuses.push(s);return true}
  }
  const providers={threads:()=>({threads:t.oauth}),facebook:()=>({
    facebook:{authorizationUrl:s=>`https://www.facebook.com/dialog/oauth?state=${s}`,exchangeCode:async()=>({token:'private-short',expiresIn:3600}),extendUserToken:async()=>({token:'private-long',expiresIn:3600}),accountPage:async()=>({pages:[{pageId:'123',displayName:'Page',pageToken:'private-page',tasks:['CREATE_CONTENT'],instagram:{id:'456',username:'IG'}}],after:null})},
    grantedPermissions:async()=>({facebook:facebookGrant,instagram:true}),profileLookup:async()=>({id:'987',name:'Profile'})
  })}
  const flow=createSocialOAuthLinkFlow({store,providers,diagnostics,clock:()=>now,encryptToken:()=>{if(encryptFails)throw Error('private-encryption-key');return 'v1.abc.def.mockcipher'}})
  return {flow,events,statuses,begins,links,calls:t.calls,read:()=>({current,staged})}
}
const cb={state,code:'private-auth-code'}
const stage=(events,name,status)=>events.find(e=>e.stage===name&&e.status===status)

test('Threads legacy complete keeps account contract; observer success stages are precise',async()=>{
  const f=threadsFixture(),events=[]
  const legacy=await f.oauth.complete('test-code')
  const observed=await f.oauth.complete('test-code',{observeStage:e=>events.push(e)})
  assert.deepEqual(legacy,observed)
  assert.equal(observed.platform,'threads');assert.equal(observed.externalId,'456')
  assert.deepEqual(events.map(e=>e.stage),expectedStages)
  assert.ok(events.every(e=>e.status==='success'&&e.source==='provider'&&Number.isInteger(e.durationMs)))
  assert.ok(!JSON.stringify(events).includes('private-'))
})
test('observer throwing never changes successful Threads result',async()=>{
  const {oauth}=threadsFixture()
  assert.equal((await oauth.complete('test-code',{observeStage(){throw Error('observer')}})).externalId,'456')
})
test('provider error metadata is safe, exact and not serialized on public error',async()=>{
  const {fetchImpl}=threadsFixture({rejectAt:'/access_token'})
  const request=createThreadsGraph({env,fetchImpl})
  await assert.rejects(()=>request({path:'access_token',authEndpoint:true,token:'private-token'}),e=>{
    assert.equal(e.code,'SOCIAL_THREADS_REAUTH_REQUIRED');assert.equal(e.status,401)
    assert.deepEqual(threadsOAuthDiagnostic(e),{httpStatus:400,providerErrorCode:190,providerErrorSubcode:463,providerTraceId:'SAFE_trace_123'})
    assert.ok(!JSON.stringify(e).includes('private-'));assert.ok(!JSON.stringify(e).includes('SAFE_trace_123'))
    return true
  })
})
test('invalid trace is dropped and publishing uncertainty is preserved',async()=>{
  const {fetchImpl}=threadsFixture({rejectAt:'/access_token',badTrace:true})
  const request=createThreadsGraph({env,fetchImpl})
  await assert.rejects(()=>request({path:'access_token',authEndpoint:true,publishing:true}),e=>{
    assert.equal(e.uncertain,true);assert.equal(threadsOAuthDiagnostic(e).providerTraceId,undefined);return true
  })
})
test('Threads link attaches one attempt, tracks real stages and waits for review',async()=>{
  const f=flowFixture();const start=await f.flow.start(req,'threads')
  assert.equal(start.id,id);assert.deepEqual(f.begins,[{actorId:'admin-1',platform:'threads'}]);assert.deepEqual(f.links,[[attempt,id]])
  assert.deepEqual(await f.flow.callback('threads',cb),{status:'review'})
  assert.deepEqual(f.statuses,['waiting','review'])
  for(const s of [...expectedStages,'encrypt_token','stage_connections'])assert.ok(stage(f.events,s,'success'),s)
  assert.ok(stage(f.events,'review_confirm','waiting'));assert.ok(!f.events.some(e=>e.stage==='save_connections'))
  assert.equal(f.read().staged[0].platform,'threads');assert.equal(f.read().staged[0].token_ciphertext,'v1.abc.def.mockcipher')
  assert.ok(!JSON.stringify(f.events).includes('private-'))
})
test('Threads failure during extension records actual provider status, later stages not run',async()=>{
  const f=flowFixture({rejectAt:'/access_token'});await f.flow.start(req,'threads')
  await assert.rejects(f.flow.callback('threads',cb),/SOCIAL_THREADS_REAUTH_REQUIRED/)
  const e=stage(f.events,'extend_token','failed');assert.ok(e);assert.equal(e.errorCode,'SOCIAL_THREADS_REAUTH_REQUIRED');assert.equal(e.httpStatus,400);assert.equal(e.providerErrorCode,190)
  assert.ok(!f.events.some(x=>x.stage==='fetch_accounts'||x.stage==='stage_connections'));assert.equal(f.statuses.at(-1),'failed');assert.equal(f.read().current,'failed')
  assert.ok(!JSON.stringify(f.events).includes('private-'))
})
test('permission and profile mismatch fail at different stages',async()=>{
  for(const [opts,expected,code] of [[{permissions:false},'verify_permissions','SOCIAL_THREADS_PERMISSIONS_REQUIRED'],[{profileId:'999'},'fetch_accounts','SOCIAL_THREADS_ACCOUNT_MISMATCH']]){
    const f=flowFixture(opts);await f.flow.start(req,'threads');await assert.rejects(f.flow.callback('threads',cb),e=>e.code===code)
    assert.equal(stage(f.events,expected,'failed')?.errorCode,code);assert.ok(!f.events.some(e=>e.stage==='stage_connections'));assert.equal(f.statuses.at(-1),'failed')
  }
})
test('encryption failure records vault failure without stage save',async()=>{
  const f=flowFixture({encryptFails:true});await f.flow.start(req,'threads');await assert.rejects(f.flow.callback('threads',cb),/SOCIAL_OAUTH_VAULT_UNAVAILABLE/)
  assert.ok(stage(f.events,'encrypt_token','failed'));assert.ok(!f.events.some(e=>e.stage==='stage_connections'));assert.equal(f.statuses.at(-1),'failed')
})
test('diagnostic database failure and mismatched provider association cannot break or misattribute OAuth',async()=>{
  const a=flowFixture({diagFails:true});await a.flow.start(req,'threads');assert.deepEqual(await a.flow.callback('threads',cb),{status:'review'});assert.equal(a.events.length,0)
  const b=flowFixture({wrongAttempt:true});await b.flow.start(req,'threads');const n=b.events.length;await b.flow.callback('threads',cb);assert.equal(b.events.length,n);assert.deepEqual(b.statuses,['waiting'])
})
test('Facebook shared flow stages both Facebook and Instagram; Instagram-only grant does not fabricate Facebook profile',async()=>{
  for(const facebookGrant of [true,false]){
    const f=flowFixture({provider:'facebook',facebookGrant});await f.flow.start(req,'facebook');assert.deepEqual(await f.flow.callback('facebook',cb),{status:'review'})
    assert.equal(f.begins[0].platform,'facebook');assert.ok(stage(f.events,'verify_permissions','success'));assert.ok(stage(f.events,'fetch_pages','success'))
    assert.deepEqual(f.read().staged.map(x=>x.platform),facebookGrant?['facebook','instagram']:['instagram'])
    assert.equal(f.read().staged[0].facebook_profile_id,facebookGrant?'987':undefined)
    assert.ok(!JSON.stringify(f.events).includes('private-'))
  }
})
test('shared writer preserves approved Threads and Meta codes, drops arbitrary text',async()=>{
  const rows=[];const db={from(){return {upsert(row){rows.push(row);return {async abortSignal(){return {data:null}}}}}},rpc(){}}
  const service=createSocialConnectionDiagnostics({db})
  for(const errorCode of ['SOCIAL_THREADS_PERMISSIONS_REQUIRED','SOCIAL_THREADS_REAUTH_REQUIRED','SOCIAL_OAUTH_GRANTS_INVALID','SOCIAL_FACEBOOK_PROFILE_REJECTED','private-token']){
    assert.equal(await service.record(attempt,{stage:'verify_permissions',status:'failed',source:'provider',errorCode}),true)
  }
  assert.deepEqual(rows.map(r=>r.error_code),['SOCIAL_THREADS_PERMISSIONS_REQUIRED','SOCIAL_THREADS_REAUTH_REQUIRED','SOCIAL_OAUTH_GRANTS_INVALID','SOCIAL_FACEBOOK_PROFILE_REJECTED','DIAGNOSTIC_STAGE_FAILED'])
})
