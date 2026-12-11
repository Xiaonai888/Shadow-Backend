import test from 'node:test'
import assert from 'node:assert/strict'
import {createSocialOAuthLinkFlow} from '../src/services/socialMedia/socialOAuthLinkFlow.service.js'
import {createSocialOAuthLinkHttp} from '../src/services/socialMedia/socialOAuthLinkHttp.service.js'
import {createThreadsOAuth} from '../src/services/socialMedia/threadsOAuth.service.js'
import {SocialOAuthError} from '../src/services/socialMedia/socialOAuthState.service.js'

const id='00000000-0000-4000-8000-000000000001',attempt='00000000-0000-4000-8000-000000000002',device='00000000-0000-4000-8000-000000000003'
const state='a'.repeat(43),now=Date.parse('2026-12-09T00:00:00Z')
const req={admin:{has_all_permissions:true,admin_id:'owner',session:{id},device:{id:device}},headers:{authorization:'Bearer private-fixture'},body:{provider:'facebook'},params:{id}}
const cb={state,code:'private-code'}
function deferred(){let release;const promise=new Promise(resolve=>{release=resolve});return {promise,release}}
const tick=()=>new Promise(resolve=>setImmediate(resolve))
function fixture({provider='facebook',issueError=null,configError=null,diagOff=false,diagFails=false,attach=false,foreign=false,wrongPlatform=false,slowWrites=false,exchangeError=null,gateExchange=false}={}){
  const exchange=deferred(),entered=deferred(),events=[],states=[],lookups=[],begins=[];let active=0,peak=0,current='pending'
  const store={async issue(){if(issueError)throw issueError;return {id,state}},async claim(){current='exchanging';return id},async stage(){current='review'},async fail(){current='failed';return true},async cancel(){current='cancelled';return {status:'cancelled'}},async approve(){return {saved:1,skipped:0}},async status(r){if(foreign||r.admin.admin_id!=='owner')throw new SocialOAuthError('SOCIAL_LINK_NOT_FOUND',404);return {id,provider,status:current,accounts:[],result:null}}}
  async function exchangeCall(){entered.release();if(gateExchange)await exchange.promise;if(exchangeError)throw exchangeError;return {token:'private-token',expiresIn:3600}}
  const threads=createThreadsOAuth({env:{SOCIAL_THREADS_APP_ID:'123',SOCIAL_THREADS_APP_SECRET:'private-secret',SOCIAL_THREADS_OAUTH_REDIRECT_URI:'https://api.example.com/api/social-oauth/link/threads'},clock:()=>now,fetchImpl:async url=>{
    const path=new URL(url).pathname
    let data
    if(path==='/oauth/access_token'){await exchangeCall();data={access_token:'private-short',user_id:'456'}}
    else if(path==='/access_token')data={access_token:'private-long',expires_in:3600}
    else if(path==='/debug_token')data={data:{is_valid:true,app_id:'123',user_id:'456',scopes:['threads_basic','threads_content_publish']}}
    else if(path==='/v1.0/me')data={id:'456',username:'fixture'}
    else throw Error('unexpected path')
    return {ok:true,status:200,json:async()=>data}
  }})
  const providers={facebook(){if(configError)throw configError;return {facebook:{authorizationUrl:s=>`https://www.facebook.com/dialog/oauth?state=${s}`,exchangeCode:exchangeCall,extendUserToken:async()=>({token:'private-long',expiresIn:3600}),accountPage:async()=>({pages:[{pageId:'123',displayName:'Page',pageToken:'private-page',tasks:['CREATE_CONTENT']}],after:null})},grantedPermissions:async()=>({facebook:true,instagram:false}),profileLookup:async()=>({id:'999',name:'Profile'})}},threads:()=>({threads})}
  const diagnostics=diagOff?null:{async begin(a){begins.push(a);return attempt},async attachLink(){return !attach},async findByLink(l){lookups.push(l);return {id:attempt,platform:wrongPlatform?'tiktok':provider}},async record(a,event){assert.equal(a,attempt);active++;peak=Math.max(peak,active);try{if(slowWrites)await tick();if(diagFails)throw Error('private-db');events.push(event);return true}finally{active--}},async setStatus(a,s){assert.equal(active,0);states.push(s);return true}}
  const flow=createSocialOAuthLinkFlow({store,providers,diagnostics,clock:()=>now,encryptToken:()=> 'v1.a.b.c'})
  return {store,flow,exchange,entered,events,states,lookups,begins,peak:()=>peak,http:createSocialOAuthLinkHttp({store,flow})}
}
function response(){return {statusCode:200,status(n){this.statusCode=n;return this},json(v){this.body=v;return this}}}
const stage=(events,s,v)=>events.some(e=>e.stage===s&&e.status===v)
for(const provider of ['facebook','threads'])test(`${provider}: processing event is persisted before slow provider exchange completes`,{timeout:4000},async()=>{
  const f=fixture({provider,gateExchange:true,slowWrites:true});const started=await f.flow.start({...req,body:{provider}},provider);assert.equal(started.diagnosticId,attempt)
  const task=f.flow.callback(provider,cb)
  try{await f.entered.promise;for(let i=0;i<8;i++)await tick();assert.ok(stage(f.events,'exchange_token','processing'));assert.ok(!stage(f.events,'exchange_token','success'));assert.ok(!stage(f.events,'save_connections','success'))}finally{f.exchange.release();await task}
  assert.ok(stage(f.events,'exchange_token','success'));assert.ok(stage(f.events,'verify_permissions','success'));assert.equal(f.states.at(-1),'review');assert.ok(f.peak()<=4);assert.doesNotMatch(JSON.stringify(f.events),/private-token|private-code|private-page|private-bearer/)
})
test('start failure returns exact stage and report ID even without OAuth link',async()=>{
  const f=fixture({issueError:new SocialOAuthError('SOCIAL_LINK_DATABASE_FAILED',503)}),res=response();await f.http.start(req,res);assert.equal(res.statusCode,503);assert.deepEqual(res.body,{ok:false,code:'SOCIAL_LINK_DATABASE_FAILED',message:'SOCIAL_LINK_DATABASE_FAILED',diagnosticId:attempt,failedStage:'create_oauth_session'});assert.ok(stage(f.events,'create_oauth_session','failed'));assert.equal(f.states.at(-1),'failed');assert.ok(!stage(f.events,'generate_authorization_url','processing'))
})
test('configuration error and unexpected error do not leak secrets',async()=>{
  for(const error of [new SocialOAuthError('SOCIAL_LINK_CALLBACK_CONFIG_REQUIRED',503),new Error('private-config-secret')]){const f=fixture({configError:error}),res=response();await f.http.start(req,res);assert.equal(res.body.failedStage,'provider_configuration');assert.equal(res.body.diagnosticId,attempt);assert.doesNotMatch(JSON.stringify(res.body),/private-config-secret/);assert.ok(stage(f.events,'provider_configuration','failed'))}
})
test('invalid identity returns stage but never creates or exposes a report',async()=>{const f=fixture(),res=response();await f.http.start({...req,headers:{}},res);assert.equal(res.statusCode,401);assert.equal(res.body.failedStage,'admin_authentication');assert.equal(res.body.diagnosticId,undefined);assert.equal(f.begins.length,0)})
test('verified link status restores exact report ID; foreign link never queries diagnostics',async()=>{
  const f=fixture(),res=response();await f.http.status(req,res);assert.equal(res.body.diagnosticId,attempt);assert.deepEqual(f.lookups,[id]);const denied=response();await f.http.status({...req,admin:{admin_id:'other'}},denied);assert.equal(denied.statusCode,404);assert.equal(denied.body.diagnosticId,undefined);assert.deepEqual(f.lookups,[id])
})
test('diagnostics disabled or link attachment failed retains original successful start contract',async()=>{for(const opts of [{diagOff:true},{attach:true}]){const f=fixture(opts),res=response();await f.http.start(req,res);assert.equal(res.body.ok,true);assert.equal(res.body.diagnosticId,undefined);assert.equal(res.body.id,id)}})
test('failed provider exchange records failure, not later stages, and no fake provider HTTP status',async()=>{const f=fixture({exchangeError:new SocialOAuthError('SOCIAL_OAUTH_META_UNAVAILABLE',502)});await f.flow.start(req,'facebook');await assert.rejects(f.flow.callback('facebook',cb),{code:'SOCIAL_OAUTH_META_UNAVAILABLE'});const event=f.events.find(e=>e.stage==='exchange_token'&&e.status==='failed');assert.equal(event.errorCode,'SOCIAL_OAUTH_META_UNAVAILABLE');assert.equal(event.httpStatus,undefined);assert.equal(f.states.at(-1),'failed');assert.ok(!stage(f.events,'extend_token','processing'))})
test('diagnostics write failure does not break successful OAuth',async()=>{const f=fixture({diagFails:true});await f.flow.start(req,'facebook');assert.deepEqual(await f.flow.callback('facebook',cb),{status:'review'});assert.equal(f.states.at(-1),'review')})
test('same-stage processing precedes completion even with slow writes, mismatched platform omitted',async()=>{const f=fixture({slowWrites:true,wrongPlatform:true});await f.flow.start(req,'facebook');const list=f.events.filter(e=>e.stage==='create_oauth_session');assert.deepEqual(list.map(e=>e.status),['processing','success']);const res=response();await f.http.status(req,res);assert.equal(res.body.diagnosticId,undefined)})
