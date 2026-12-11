import test from 'node:test'
import assert from 'node:assert/strict'
import {createServer,request} from 'node:http'
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {createSocialOAuthLinkStore} from '../src/services/socialMedia/socialOAuthLinkStore.service.js'
import {createSocialOAuthLinkFlow} from '../src/services/socialMedia/socialOAuthLinkFlow.service.js'
import {createSocialOAuthLinkLifecycle} from '../src/services/socialMedia/socialOAuthLinkLifecycle.service.js'
import {verifiedSocialOAuthContext} from '../src/services/socialMedia/socialOAuthAdminFlow.service.js'
const uuid=n=>`00000000-0000-4000-8000-${String(n).padStart(12,'0')}`
const id=uuid(1), session=uuid(2),device=uuid(3),attempt=uuid(4)
const expiry='2030-01-01T00:00:00.000Z'
const hash=v=>createHash('sha256').update(v).digest('hex')
const expectedBinding=hash(`${hash(JSON.stringify([session,device]))}:sync`)
// Real Node IncomingMessage; authentication is simulated AFTER middleware, never exposed publicly.
// No actual database, access token, or third-party request is used.
async function realRequest(work,{auth='Bearer fixture-only',admin={admin_id:'owner',has_all_permissions:true,session:{id:session},device:{id:device}}}={}){
  let outcome
  const server=createServer(async(req,res)=>{
    req.admin=admin;req.body={provider:'facebook',connectionId:uuid(99)}
    try{outcome={value:await work(req)}}catch(error){outcome={error}}
    res.end('done')
  })
  try{
    await new Promise((resolve,reject)=>server.once('error',reject).listen(0,'127.0.0.1',resolve))
    await new Promise((resolve,reject)=>{const r=request({host:'127.0.0.1',port:server.address().port,path:'/',headers:auth?{authorization:auth}:{}},res=>{res.resume();res.on('end',resolve);res.on('error',reject)});r.on('error',reject);r.setTimeout(5000,()=>r.destroy(new Error('test timeout')));r.end()})
    if(outcome.error)throw outcome.error
    return outcome.value
  }finally{await new Promise(resolve=>server.close(resolve))}
}
function fixture({failIssue=false,expired=false}={}){
  const calls=[],events=[],statuses=[],attached=[];let linkId=id,provider='facebook'
  const db={async rpc(name,args){calls.push({name,args});if(name.endsWith('issue_v7')){linkId=args.p_id;provider=args.p_provider;return failIssue?{error:{code:'fixture'}}:{data:true}}if(args.p_actor_id!=='owner'||args.p_session_hash!==expectedBinding)return {data:null};if(name.endsWith('status_v7'))return {data:{id:linkId,provider,status:expired?'expired':'review',expiresAt:expiry,accounts:expired?[]:[{platform:'facebook',externalId:'123',displayName:'Test'}],result:null}};if(name.endsWith('approve_v7'))return {data:{saved:1,skipped:0}};if(name.endsWith('cancel_v7'))return {data:true};throw Error('unexpected RPC')},from(){return {select(){return this},eq(k,v){if(k==='session_hash')assert.equal(v,expectedBinding);return this},limit(){return this},async abortSignal(){return {data:[{id:linkId,provider,status:'pending',expires_at:expiry}]}}}}}
  const diagnostics={async begin(a){assert.equal(a.actorId,'owner');return attempt},async attachLink(a,l){attached.push([a,l]);return true},async findByLink(){return {id:attempt,platform:provider}},async record(a,e){assert.equal(a,attempt);events.push(e);return true},async setStatus(a,s){statuses.push(s);return true}}
  const providers={facebook:()=>({facebook:{authorizationUrl:s=>`https://www.facebook.com/dialog/oauth?state=${s}`}}),threads:()=>({threads:{authorizationUrl:s=>`https://www.threads.net/oauth/authorize?state=${s}`}})}
  const store=createSocialOAuthLinkStore(db),flow=createSocialOAuthLinkFlow({store,providers,diagnostics}),lifecycle=createSocialOAuthLinkLifecycle({store,diagnostics,db})
  return {store,flow,lifecycle,calls,events,statuses,attached}
}
test('real HTTP request headers are not enumerable but direct verification works',async()=>{await realRequest(req=>{assert.ok(req.headers.authorization);assert.equal(({...req}).headers,undefined);assert.equal(verifiedSocialOAuthContext(req,'facebook').context.actorId,'owner')})})
test('issue, status, approve and cancel retain original owner/session binding on real requests',async()=>{const f=fixture();await realRequest(async req=>{const before=req.body;const start=await f.store.issue(req,'facebook');assert.equal((await f.store.status(req,start.id)).status,'review');assert.deepEqual(await f.store.approve(req,start.id,['facebook:123']),{saved:1,skipped:0});assert.deepEqual(await f.store.cancel(req,start.id),{status:'cancelled'});assert.equal(req.body,before)});assert.equal(f.calls.length,4);assert.ok(f.calls.every(c=>c.args.p_session_hash===expectedBinding));assert.doesNotMatch(JSON.stringify(f.calls),/fixture-only/);assert.ok(f.calls.every(c=>c.args.p_actor_id==='owner'))})
for(const platform of ['facebook','threads'])test(`${platform}: real HTTP start creates report and binds it to link`,async()=>{const f=fixture();const started=await realRequest(req=>f.flow.start(req,platform));assert.ok(started.authorizationUrl.startsWith('https://'));assert.deepEqual(f.attached,[[attempt,started.id]]);assert.deepEqual(f.statuses,['waiting']);assert.ok(f.events.some(e=>e.stage==='create_oauth_session'&&e.status==='success'));assert.ok(f.events.some(e=>e.stage==='generate_authorization_url'&&e.status==='success'))})
test('real request database failure records exact failed stage',async()=>{const f=fixture({failIssue:true});await assert.rejects(realRequest(req=>f.flow.start(req,'facebook')),{code:'SOCIAL_LINK_DATABASE_FAILED'});assert.deepEqual(f.statuses,['failed']);assert.ok(f.events.some(e=>e.stage==='create_oauth_session'&&e.status==='failed'&&e.errorCode==='SOCIAL_LINK_DATABASE_FAILED'));assert.ok(!f.events.some(e=>e.stage==='generate_authorization_url'))})
test('expired link reconciliation preserves verified session hash',async()=>{const f=fixture({expired:true});assert.deepEqual(await realRequest(req=>f.lifecycle.reconcile(req,id)),{reconciled:true,status:'expired'});assert.deepEqual(f.statuses,['timeout']);assert.ok(f.events.some(e=>e.stage==='receive_callback'&&e.status==='timeout'))})
test('missing bearer and non-admin still rejected before RPC',async()=>{const f=fixture();await assert.rejects(realRequest(req=>f.store.issue(req,'facebook'),{auth:''}),{code:'SOCIAL_OAUTH_IDENTITY_INVALID'});await assert.rejects(realRequest(req=>f.store.issue(req,'facebook'),{admin:{has_all_permissions:false}}),{code:'SOCIAL_ADMIN_PERMISSION_REQUIRED'});assert.equal(f.calls.length,0)})
test('different authenticated device cannot access existing link',async()=>{const f=fixture();const started=await realRequest(req=>f.store.issue(req,'facebook'));await assert.rejects(realRequest(req=>f.store.status(req,started.id),{admin:{admin_id:'owner',has_all_permissions:true,session:{id:session},device:{id:uuid(99)}}}),{code:'SOCIAL_LINK_NOT_FOUND'})})
test('vault guard keeps real headers, without spreading request',()=>{const code=readFileSync(new URL('../src/routes/adminSocialOAuthLink.routes.js',import.meta.url),'utf8');assert.match(code,/verifiedSocialOAuthContext\(\{admin:req\?\.admin,headers:req\?\.headers,body:\{\}\},'facebook'\)/);assert.doesNotMatch(code,/verifiedSocialOAuthContext\(\{\s*\.\.\.req/);assert.match(code,/router\.post\('\/start',edge,requireAdminSession,requireLinkPermission,write/);})
