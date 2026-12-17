import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createFacebookOAuth} from '../src/services/socialMedia/facebookOAuth.service.js'
import {createSocialOAuthLinkFlow} from '../src/services/socialMedia/socialOAuthLinkFlow.service.js'
import {createSocialConnectionDiagnostics} from '../src/services/socialMedia/socialConnectionDiagnostics.service.js'
import {createSocialConnectionDiagnosticsRead} from '../src/services/socialMedia/socialConnectionDiagnosticsRead.service.js'

const env={SOCIAL_META_APP_ID:'123',SOCIAL_META_APP_SECRET:'test-only-secret',SOCIAL_META_GRAPH_VERSION:'v27.0',SOCIAL_META_LOGIN_CONFIG_ID:'456',SOCIAL_META_OAUTH_REDIRECT_URI:'https://example.org/api/social-oauth/link/facebook'}
const uid='00000000-0000-4000-8000-000000000001'
const oauthCode='private-code',token='private-token'
const ordinary={access_token:token,expires_in:3600}
const time=()=>Math.floor(Date.now()/1000)
const verified=()=>({data:{is_valid:true,app_id:'123',user_id:'10',type:'USER',expires_at:time()+3500}})
function fixture(responses){
  const requests=[],events=[],staged=[]
  const facebook=createFacebookOAuth({env,fetchImpl:async(url,opts)=>{
    requests.push({url,opts})
    const reply=responses.shift()
    if(!reply)throw new Error('network')
    return Response.json(reply,{status:reply.error?400:200})
  }})
  const db={rpc:async()=>{},from(table){
    const attempt=table.endsWith('_attempts'),stamp=new Date().toISOString()
    const q={select(){return q},eq(){return q},gte(){return q},order(){return q},limit(){return q},
      upsert(row){events.push({...row,created_at:stamp,id:uid});return q},
      async abortSignal(){return {data:attempt?[{id:uid,platform:'facebook',operation:'connect',status:'failed',created_at:stamp,updated_at:stamp,finished_at:stamp}]:events}}}
    return q
  }}
  const diagnostics={...createSocialConnectionDiagnostics({db}),findByLink:async()=>({id:uid,platform:'facebook'}),setStatus:async()=>true}
  const store={issue:async()=>{},claim:async()=>uid,stage:async(_,rows)=>staged.push(...rows),fail:async()=>{}}
  const providers={facebook:()=>({facebook,grantedPermissions:async()=>({facebook:true,instagram:true})}),threads:()=>{}}
  const flow=createSocialOAuthLinkFlow({store,providers,diagnostics,encryptToken:()=> 'v1.aa.bb.cc'})
  return {facebook,requests,staged,events,run:()=>flow.callback('facebook',{state:'a'.repeat(43),code:oauthCode}),
    report:()=>createSocialConnectionDiagnosticsRead({db}).detail('admin',uid)}
}
const pages={data:[{id:'22',name:'Test',access_token:'private-page',tasks:['CREATE_CONTENT'],instagram_business_account:{id:'23',username:'example'}}]}
for(const value of [3600,'3600']){
  test('normal expiry ('+typeof value+') on both exchanges requires no extra request',async()=>{
    const response={...ordinary,expires_in:value}
    const f=fixture([response,response,pages])
    assert.deepEqual(await f.run(),{status:'review'})
    assert.equal(f.staged.length,2)
    assert.deepEqual(f.requests.map(x=>x.url.pathname),['/v27.0/oauth/access_token','/v27.0/oauth/access_token','/v27.0/me/accounts'])
    assert.doesNotMatch(JSON.stringify([f.staged,f.events]),/private-|test-only-secret/)
  })
}
for(const value of [undefined,null,0,'0']){
  test('check missing or zero expiry ('+typeof value+' '+value+') without replaying the code',async()=>{
    const response={access_token:token,expires_in:value}
    const info=verified()
    info.data.data_access_expires_at=time()+1800
    const f=fixture([response,info,response,info,pages])
    assert.equal((await f.run()).status,'review')
    assert.equal(f.requests.length,5)
    assert.equal(f.requests.filter(x=>x.url.searchParams.has('code')).length,1)
    for(const i of [1,3]){
      const {url,opts}=f.requests[i]
      assert.equal(url.origin,'https://graph.facebook.com')
      assert.equal(url.pathname,'/v27.0/debug_token')
      assert.equal(url.searchParams.get('input_token'),token)
      assert.equal(opts.headers.Authorization,'Bearer 123|test-only-secret')
      assert.equal(opts.redirect,'error')
      assert.equal(opts.cache,'no-store')
      assert.equal(url.href.includes(env.SOCIAL_META_APP_SECRET),false)
    }
    assert.ok(Date.parse(f.staged[1].token_expires_at)<=info.data.data_access_expires_at*1000+1000)
    assert.ok(Date.parse(f.staged[1].token_expires_at)>Date.now()+1700000)
    assert.equal(f.staged[0].token_expires_at,null)
  })
}
const missing={access_token:token}
const debug=(fields)=>({data:{...verified().data,...fields}})
for(const [label,responses,code,stage='exchange_token',reportCode=code] of [
  ['missing token',[{expires_in:20}],'SOCIAL_FB_ACCESS_TOKEN_MISSING'],
  ['bad token',[{access_token:'bad token'}],'SOCIAL_FB_ACCESS_TOKEN_MALFORMED'],
  ['bad expiry',[{...ordinary,expires_in:'3600s'}],'SOCIAL_FB_EXPIRY_INVALID'],
  ['negative expiry',[{...ordinary,expires_in:-1}],'SOCIAL_FB_EXPIRY_INVALID'],
  ['fractional expiry',[{...ordinary,expires_in:1.5}],'SOCIAL_FB_EXPIRY_INVALID'],
  ['oversized expiry',[{...ordinary,expires_in:31536001}],'SOCIAL_FB_EXPIRY_OUT_OF_RANGE'],
  ['wrong app',[missing,debug({app_id:'111'})],'SOCIAL_FB_APP_MISMATCH'],
  ['invalid token',[missing,debug({is_valid:false})],'SOCIAL_FB_DEBUG_INVALID'],
  ['invalid user',[missing,debug({user_id:null})],'SOCIAL_FB_USER_TOKEN_REQUIRED'],
  ['wrong token type',[missing,debug({type:'PAGE'})],'SOCIAL_FB_USER_TOKEN_REQUIRED'],
  ['expired token',[missing,debug({expires_at:time()-1})],'SOCIAL_FB_TOKEN_EXPIRED'],
  ['expired data access',[missing,debug({data_access_expires_at:time()-1})],'SOCIAL_FB_TOKEN_EXPIRED'],
  ['unknown expiry',[missing,debug({expires_at:0})],'SOCIAL_FB_EXPIRY_UNCONFIRMED','exchange_token','SOCIAL_FB_EX_IN_MISSING_AT_ZERO_DATA_MISSING'],
  ['no debug response',[missing],'SOCIAL_FB_DEBUG_UNAVAILABLE'],
  ['debug rejected',[missing,{error:{code:190,message:'private-message'}}],'SOCIAL_FB_DEBUG_REJECTED'],
  ['extended expiry not confirmed',[ordinary,missing,debug({expires_at:null})],'SOCIAL_FB_EXPIRY_UNCONFIRMED','extend_token'],
  ['Meta error remains distinct',[{error:{code:100,message:'private-message'}}],'SOCIAL_OAUTH_META_REJECTED']
]){
  test(label+' stops import and returns a fixed code in the admin report',async()=>{
    const f=fixture(responses)
    await assert.rejects(f.run(),{code})
    assert.equal(f.staged.length,0)
    const report=await f.report()
    const failed=report.events.filter(e=>e.status==='failed')
    assert.equal(failed.length,1)
    assert.equal(failed[0].stage,stage)
    assert.equal(failed[0].errorCode,reportCode)
    if(code==='SOCIAL_FB_DEBUG_REJECTED')assert.equal(failed[0].providerErrorCode,'190')
    assert.doesNotMatch(JSON.stringify(report),/private-|test-only-secret|input_token|graph\.facebook/)
  })
}

for(const [input,expiry,limit,expected] of [
  [undefined,undefined,undefined,'MISSING_AT_MISSING_DATA_MISSING'],
  [undefined,0,time()+7200,'MISSING_AT_ZERO_DATA_FUTURE'],
  [0,'0',time()-120,'ZERO_AT_TEXTZERO_DATA_PAST'],
  ['0',null,0,'TEXTZERO_AT_NULL_DATA_ZERO'],
  [null,'',null,'NULL_AT_EMPTY_DATA_NULL'],
  [0,-1,'0','ZERO_AT_NEGATIVE_DATA_TEXTZERO'],
  [null,1.2,'private-date','NULL_AT_BADNUMBER_DATA_BADTEXT'],
  [undefined,'private-token',false,'MISSING_AT_BADTEXT_DATA_TYPE'],
  [0,{message:'private'},0,'ZERO_AT_TYPE_DATA_ZERO']
]){
  test('exchange diagnostics only · '+expected,async()=>{
    const f=fixture([{...missing,expires_in:input},debug({expires_at:expiry,data_access_expires_at:limit})])
    await assert.rejects(f.run(),{code:'SOCIAL_FB_EXPIRY_UNCONFIRMED',status:502})
    const report=await f.report()
    const failures=report.events.filter(e=>e.status==='failed')
    assert.equal(failures.length,1)
    assert.equal(failures[0].errorCode,'SOCIAL_FB_EX_IN_'+expected)
    assert.equal(failures[0].stage,'exchange_token')
    assert.equal(report.events.some(e=>e.stage==='extend_token'),false)
    assert.deepEqual(f.requests.map(r=>r.url.pathname),['/v27.0/oauth/access_token','/v27.0/debug_token'])
    assert.deepEqual(f.staged,[])
    assert.doesNotMatch(JSON.stringify(report),/private|test-only-secret|graph\.facebook|input_token/)
  })
}
test('reject diagnostic strings outside the exact failed exchange branch',async()=>{
  const rows=[]
  const db={rpc:async()=>{},from:()=>({upsert(row){rows.push(row);return {abortSignal:async()=>({})}}})}
  const service=createSocialConnectionDiagnostics({db})
  const event={stage:'exchange_token',status:'failed',source:'provider',errorCode:'SOCIAL_FB_EX_IN_MISSING_AT_ZERO_DATA_FUTURE'}
  for(const patch of [{stage:'extend_token'},{source:'admin'},{errorCode:event.errorCode+'_SECRET'},{errorCode:'SOCIAL_FB_EX_IN_ZERO_AT_PRIVATE_DATA_ZERO'}]){
    await service.record(uid,{...event,...patch})
    assert.equal(rows.at(-1).error_code,'DIAGNOSTIC_STAGE_FAILED')
  }
})
