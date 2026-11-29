import test from 'node:test'
import assert from 'node:assert/strict'
import {createFacebookAccountDirectory,facebookDirectoryPage,verifiedFacebookProfile} from '../services/socialMedia/facebookAccountDirectory.service.js'

const id='12345678-1234-1234-1234-123456789abc'
const row={id,external_id:'12345',display_name:'Example Profile',status:'connected',page_count:3,token_ciphertext:'SECRET'}
const profile={id:'12345',name:' Example Profile '}
const pageRow={platform:'facebook',external_id:'999',display_name:'Example Page',token_ciphertext:'v1.abc.def.ghi',token_expires_at:null}
function fake(data){const calls=[];return {calls,dir:createFacebookAccountDirectory({rpc:async(method,args)=>{calls.push({method,args});return {data}}})}}

test('page validation is bounded and strict',()=>{
  for(const [value,expected] of [[undefined,1],['1',1],[2,2],['10000',10000]])assert.equal(facebookDirectoryPage(value),expected)
  for(const value of [null,0,'0','01','1.5',10001,[],{},'2x'])assert.throws(()=>facebookDirectoryPage(value),{code:'SOCIAL_FACEBOOK_ACCOUNT_PAGE_INVALID'})
})
test('verified profile contains only identity metadata',()=>{
  assert.deepEqual(verifiedFacebookProfile({...profile,token:'SECRET'}),{id:'12345',name:'Example Profile'})
  assert.throws(()=>verifiedFacebookProfile({id:'fake',name:'Example'}),{code:'SOCIAL_FACEBOOK_PROFILE_INVALID'})
})
test('accounts list uses one RPC and strips private fields',async()=>{
  const {dir,calls}=fake({page:1,hasMore:false,items:[row]})
  assert.deepEqual(await dir.list('1'),{page:1,hasMore:false,items:[{id,external_id:'12345',display_name:'Example Profile',status:'connected',page_count:3}]})
  assert.deepEqual(calls,[{method:'social_facebook_accounts_list_v6',args:{p_page:1}}])
})
test('page popup uses account UUID and strips private fields',async()=>{
  const {dir,calls}=fake({page:2,hasMore:false,items:[row]})
  assert.deepEqual(await dir.pages(id.toUpperCase(),'2'),{page:2,hasMore:false,items:[{id,external_id:'12345',display_name:'Example Profile',status:'connected'}]})
  assert.deepEqual(calls,[{method:'social_facebook_account_pages_list_v6',args:{p_account_id:id,p_page:2}}])
})
test('bad account UUID or page does not query database',async()=>{
  const {dir,calls}=fake(null)
  await assert.rejects(dir.pages('bad',1),{code:'SOCIAL_FACEBOOK_ACCOUNT_INVALID'})
  await assert.rejects(dir.list('0'),{code:'SOCIAL_FACEBOOK_ACCOUNT_PAGE_INVALID'})
  assert.equal(calls.length,0)
})
test('missing profile returns 404',async()=>{
  const {dir}=fake({state:'not_found'})
  await assert.rejects(dir.pages(id,1),{code:'SOCIAL_FACEBOOK_ACCOUNT_NOT_FOUND',status:404})
})
test('malformed list and duplicate external IDs are rejected',async()=>{
  for(const data of [{page:2,hasMore:false,items:[]},{page:1,hasMore:true,items:[]},{page:1,hasMore:false,items:[row,row]},{page:1,hasMore:false,items:[{...row,page_count:-1}]}]){
    await assert.rejects(fake(data).dir.list(1),{code:'SOCIAL_FACEBOOK_ACCOUNT_DATABASE_FAILED'})
  }
})
test('atomic import carries verified identity and encrypted rows only',async()=>{
  const {dir,calls}=fake({saved:2,skipped:0,profileId:id,pageCount:1})
  const ig={...pageRow,platform:'instagram',token_expires_at:'2027-01-01T00:00:00Z'}
  assert.deepEqual(await dir.importRows(profile,[{...pageRow,token:'SECRET'},ig]),{saved:2,skipped:0,profileId:id,pageCount:1})
  assert.deepEqual(calls,[{method:'social_facebook_import_admin_v6',args:{p_profile_id:'12345',p_display_name:'Example Profile',p_rows:[pageRow,ig]}}])
})
test('empty verified snapshot is allowed',async()=>{
  const {dir,calls}=fake({saved:0,skipped:0,profileId:id,pageCount:0})
  assert.equal((await dir.importRows(profile,[])).pageCount,0)
  assert.deepEqual(calls[0].args.p_rows,[])
})
test('invalid rows and duplicate pages fail before RPC',async()=>{
  const {dir,calls}=fake(null)
  for(const rows of [[pageRow,pageRow],[{...pageRow,platform:'threads'}],[{...pageRow,token_ciphertext:'raw'}]])await assert.rejects(dir.importRows(profile,rows),{code:'SOCIAL_FACEBOOK_ACCOUNT_INVALID'})
  assert.equal(calls.length,0)
})
test('database errors are sanitized',async()=>{
  const dir=createFacebookAccountDirectory({rpc:async()=>{throw Error('SECRET')}})
  await assert.rejects(dir.list(1),e=>e.status===503&&!e.message.includes('SECRET'))
})
test('unexpected import result fails closed',async()=>{
  const {dir}=fake({saved:1,skipped:0,profileId:id,pageCount:0})
  await assert.rejects(dir.importRows(profile,[pageRow]),{code:'SOCIAL_FACEBOOK_ACCOUNT_DATABASE_FAILED'})
})
