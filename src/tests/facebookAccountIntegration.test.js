import test from 'node:test'
import assert from 'node:assert/strict'
import {createSocialOAuthAdmin} from '../services/socialMedia/socialOAuthAdmin.service.js'
import {createSocialOAuthAccountStore} from '../services/socialMedia/socialOAuthAccountStore.service.js'
import {createFacebookAccountDirectory} from '../services/socialMedia/facebookAccountDirectory.service.js'

const profile={id:'1001',name:'Admin Profile'}
const profileId='a1111111-1111-4111-8111-111111111111'
const context={actorId:'admin',sessionBinding:'session',provider:'facebook'}
const cipher='v1.abc.def.ghi'
const page={pageId:'2001',displayName:'Page One',pageToken:'secret-page-token',tasks:['CREATE_CONTENT'],instagram:null}
const make=({pages=[page],grants={facebook:true,instagram:false},lookup=async()=>profile,withLookup=true}={})=>{
  const calls=[],tokens=[]
  const db={async rpc(name,args){calls.push({name,args});return {data:name==='social_facebook_import_admin_v6'?{saved:args.p_rows.length,skipped:0,profileId,pageCount:args.p_rows.filter(r=>r.platform==='facebook').length}:{saved:args.p_rows.length,skipped:0}}}}
  const accountStore=createSocialOAuthAccountStore({db,facebookDirectory:createFacebookAccountDirectory(db),encryptToken(token){tokens.push(token);return cipher}})
  const service=createSocialOAuthAdmin({stateStore:{issue:async()=> 'state',consume:async()=>true},facebook:{authorizationUrl:()=> 'url',exchangeCode:async()=>({token:'initial',expiresIn:60}),extendUserToken:async()=>({token:'extended',expiresIn:3600}),accountPage:async()=>({pages,after:null})},grantedPermissions:async()=>grants,accountStore,...(withLookup?{profileLookup:lookup}:{})})
  return {calls,tokens,accountStore,complete:()=>service.complete(context,{state:'state',code:'code'})}
}
test('Facebook sync imports verified profile and encrypted Page rows through directory RPC',async()=>{
  const {complete,calls,tokens}=make({lookup:async token=>{assert.equal(token,'extended');return profile}})
  const result=await complete()
  assert.equal(result.profileId,profileId);assert.equal(result.pageCount,1)
  assert.equal(calls.length,1);assert.equal(calls[0].name,'social_facebook_import_admin_v6')
  assert.equal(calls[0].args.p_profile_id,profile.id)
  assert.equal(calls[0].args.p_rows[0].token_ciphertext,cipher)
  assert.equal(tokens[0],page.pageToken)
  assert.ok(!JSON.stringify(calls).includes(page.pageToken))
  assert.ok(!JSON.stringify(result).includes(page.pageToken))
})
test('zero granted Pages still creates a verified profile directory record',async()=>{
  const {complete,calls}=make({pages:[]});assert.equal((await complete()).pageCount,0);assert.deepEqual(calls[0].args.p_rows,[])
})
test('failed profile lookup prevents database changes',async()=>{
  const {complete,calls}=make({lookup:async()=>{throw new Error('lookup failed')}});await assert.rejects(complete(),/lookup failed/);assert.equal(calls.length,0)
})
test('legacy import without profile still uses v2',async()=>{
  const {complete,calls}=make({withLookup:false});assert.equal((await complete()).saved,1);assert.equal(calls[0].name,'social_oauth_import_admin_v2')
})
test('Instagram-only grants do not replace Facebook profile Page mapping',async()=>{
  const {complete,calls}=make({pages:[{...page,instagram:{id:'3001',username:'ig'}}],grants:{facebook:false,instagram:true},lookup:async()=>assert.fail('unexpected lookup')});assert.equal((await complete()).instagramFound,1);assert.equal(calls[0].name,'social_oauth_import_admin_v2')
})
test('Threads imports retain existing RPC',async()=>{
  const {accountStore,calls}=make();const result=await accountStore.importAdmin([{platform:'threads',externalId:'3001',displayName:'Threads',token:'token',expiresAt:new Date(Date.now()+3600000).toISOString()}]);assert.equal(result.saved,1);assert.equal(calls[0].name,'social_oauth_import_admin_v2')
})
test('invalid profile prevents encryption and writes',async()=>{
  const {complete,calls,tokens}=make({lookup:async()=>({id:'bad',name:'Profile'})});await assert.rejects(complete(),{code:'SOCIAL_FACEBOOK_PROFILE_INVALID'});assert.equal(calls.length,0);assert.equal(tokens.length,0)
})
