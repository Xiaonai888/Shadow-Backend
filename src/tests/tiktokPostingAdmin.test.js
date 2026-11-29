import test from 'node:test'
import assert from 'node:assert/strict'
import {validateTikTokAdminPreview,validateTikTokAdminApproval,validateTikTokAdminHistory} from '../services/socialMedia/tiktokPostingAdminValidation.service.js'
import {tikTokPostingAdminError,wrapTikTokPostingAdmin} from '../services/socialMedia/tiktokPostingAdminError.service.js'
import {createTikTokPostingAdminFlow} from '../services/socialMedia/tiktokPostingAdminFlow.service.js'
import {createTikTokPostingAdminRouter} from '../services/socialMedia/tiktokPostingAdminRouter.service.js'
const accountId='12345678-1234-1234-1234-123456789abc',sourceId='12345678-1234-1234-1234-123456789abd',requestId='12345678-1234-1234-1234-123456789abe'
const body={accountId,sourceId,source:'promotion',language:'km'},approval={...body,requestId,sourceRevision:'2026-11-29T12:00:00.000Z',approvedDigest:'a'.repeat(64),confirmed:true}
function fixture({enabled=()=>true,accessEnabled=()=>true,verifyAdmin=()=>({actorId:'owner'}),approve=async()=>({id:requestId,created:true}),wakeError=false}={}){
  const calls=[]
  const getIntegration=async()=>{calls.push('integration');return {preview:async input=>{calls.push(input);return {content:{title:'test'}}},approve:async(input,ctx)=>{calls.push({input,ctx});return approve()},history:async filters=>{calls.push(filters);return {items:[]}}}}
  const wake=()=>{calls.push('wake');if(wakeError)throw Error('wake')}
  return {calls,flow:createTikTokPostingAdminFlow({getIntegration,verifyAdmin,wake,enabled,accessEnabled})}
}
test('preview refuses extra media or actor values',()=>{for(const extra of [{media:{}},{actorId:'owner'},{confirmed:true}])assert.throws(()=>validateTikTokAdminPreview({...body,...extra}),{code:'SOCIAL_TIKTOK_ADMIN_INPUT_INVALID'})})
test('only supported languages and source accepted',()=>{assert.throws(()=>validateTikTokAdminPreview({...body,source:'author'}));assert.throws(()=>validateTikTokAdminPreview({...body,language:'fr'}))})
test('approval requires explicit boolean and digest',()=>{assert.throws(()=>validateTikTokAdminApproval({...approval,confirmed:'true'}));assert.throws(()=>validateTikTokAdminApproval({...approval,approvedDigest:'invalid'}));assert.deepEqual(validateTikTokAdminApproval(approval),approval)})
test('history validates scalars and paging',()=>{assert.deepEqual(validateTikTokAdminHistory({days:'30',page:'2'}),{days:30,page:2,source:'all',language:'all',status:'all'});for(const q of [{days:['7']},{page:'1001'},{status:'sent'},{unknown:'1'}])assert.throws(()=>validateTikTokAdminHistory(q))})
test('unauthorized never initializes service',async()=>{const f=fixture({verifyAdmin:()=>{throw Object.assign(Error(),{code:'SOCIAL_ADMIN_PERMISSION_REQUIRED'})}});await assert.rejects(f.flow.preview({body}));assert.deepEqual(f.calls,[])})
test('disabled upload cannot preview or enqueue',async()=>{const f=fixture({enabled:()=>false});await assert.rejects(f.flow.preview({body}),{code:'SOCIAL_TIKTOK_DRAFT_DISABLED'});await assert.rejects(f.flow.approve({body:approval}),{code:'SOCIAL_TIKTOK_DRAFT_DISABLED'});assert.deepEqual(f.calls,[])})
test('history remains readable with upload off',async()=>{const f=fixture({enabled:()=>false});assert.deepEqual(await f.flow.history({query:{source:'event'}}),{items:[]})})
test('base access disabled blocks history',async()=>{const f=fixture({accessEnabled:()=>false});await assert.rejects(f.flow.history({query:{}}),{code:'SOCIAL_TIKTOK_OAUTH_DISABLED'});assert.deepEqual(f.calls,[])})
test('preview never wakes worker',async()=>{const f=fixture();assert.deepEqual(await f.flow.preview({body}),{preview:{content:{title:'test'}}});assert.equal(f.calls.length,2)})
test('approval uses verified actor and wakes worker',async()=>{const f=fixture();assert.deepEqual(await f.flow.approve({body:approval}),{id:requestId,created:true,autoPostAvailable:false});assert.equal(f.calls[1].ctx.actorId,'owner');assert.equal(f.calls[2],'wake')})
test('approval failure never wakes',async()=>{const f=fixture({approve:async()=>{throw Error('failed')}});await assert.rejects(f.flow.approve({body:approval}));assert.ok(!f.calls.includes('wake'))})
test('wake error does not report persisted approval as failed',async()=>{const f=fixture({wakeError:true});assert.equal((await f.flow.approve({body:approval})).created,true)})
test('unknown errors never leak raw messages',()=>{assert.deepEqual(tikTokPostingAdminError(Error('secret token')), {status:500,code:'SOCIAL_TIKTOK_ADMIN_REQUEST_FAILED',message:'TikTok posting request failed'});assert.equal(tikTokPostingAdminError({code:'SOCIAL_TIKTOK_DRAFT_SCOPE_REQUIRED'}).status,409)})
test('wrapper returns safe error response',async()=>{let status,output;const res={status(v){status=v;return this},json(v){output=v;return v}};await wrapTikTokPostingAdmin(async()=>{throw Error('token')})({},res);assert.equal(status,500);assert.equal(output.ok,false);assert.ok(!JSON.stringify(output).includes('token'))})
test('router protects all four routes with session middleware',()=>{const routes=[],session=()=>{},router={get:(...a)=>routes.push(['GET',...a]),post:(...a)=>routes.push(['POST',...a])};createTikTokPostingAdminRouter({router,rateLimit:()=>()=>{},ipKeyGenerator:()=> 'ip',requireAdminSession:session,verifyAdmin:()=>({actorId:'owner'}),getIntegration:async()=>({})});assert.deepEqual(routes.map(x=>x.slice(0,2)),[['GET','/capabilities'],['POST','/preview'],['POST','/approve'],['GET','/history']]);assert.ok(routes.every(x=>x[4]===session))})
