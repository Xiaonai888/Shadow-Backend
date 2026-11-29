import test from 'node:test'
import assert from 'node:assert/strict'
import {createFacebookAccountDirectoryOperations} from '../services/socialMedia/facebookAccountDirectoryOperations.service.js'
import {createFacebookAccountDirectory} from '../services/socialMedia/facebookAccountDirectory.service.js'

const id='12345678-1234-1234-1234-123456789012'
const owner={has_all_permissions:true}
const account={id,external_id:'123',display_name:'Profile',status:'connected',page_count:1}
const page={id,external_id:'456',display_name:'Page',status:'connected'}
function setup(){
  const calls=[]
  const directory=createFacebookAccountDirectory({rpc:async(method,args)=>{
    calls.push([method,args])
    return {data:{page:args.p_page,hasMore:false,items:[method==='social_facebook_accounts_list_v6'?account:page]}}
  }})
  return {calls,ops:createFacebookAccountDirectoryOperations(directory)}
}
test('account list matches Admin API response contract',async()=>{
  const {calls,ops}=setup()
  assert.deepEqual(await ops.list({admin:owner,query:{page:'2'}}),{page:2,hasMore:false,items:[account]})
  assert.deepEqual(calls,[['social_facebook_accounts_list_v6',{p_page:2}]])
})
test('page list loads only requested account',async()=>{
  const {calls,ops}=setup()
  assert.deepEqual(await ops.pages({admin:owner,params:{id},query:{page:'1'}}),{page:1,hasMore:false,items:[page]})
  assert.deepEqual(calls,[['social_facebook_account_pages_list_v6',{p_account_id:id,p_page:1}]])
})
test('only owner can access directory',async()=>{
  const {calls,ops}=setup()
  await assert.rejects(ops.list({admin:{has_all_permissions:false}}),{code:'SOCIAL_ADMIN_PERMISSION_REQUIRED'})
  await assert.rejects(ops.pages({}),{code:'SOCIAL_ADMIN_PERMISSION_REQUIRED'})
  assert.equal(calls.length,0)
})
test('invalid account or pagination is rejected before RPC',async()=>{
  const {calls,ops}=setup()
  await assert.rejects(ops.pages({admin:owner,params:{id:'invalid'}}),{code:'SOCIAL_FACEBOOK_ACCOUNT_INVALID'})
  await assert.rejects(ops.list({admin:owner,query:{page:'0'}}),{code:'SOCIAL_FACEBOOK_ACCOUNT_PAGE_INVALID'})
  assert.equal(calls.length,0)
})
