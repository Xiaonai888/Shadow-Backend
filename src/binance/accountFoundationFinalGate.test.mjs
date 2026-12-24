import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountApi} from './accountApi.mjs';
import {createActiveAccount} from './activeAccount.mjs';
import {createAccountStore} from './accountStore.mjs';

const A='12345678-1234-1234-1234-123456789abc';
const B='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
const apiFor = response => {
  let writes=0;
  const client={schema:()=>({rpc:async(name,args)=>{
    assert.equal(name,'binance_bot_select_account');
    assert.equal(args.p_id,A);
    writes++;
    return response;
  }})};
  const active=createActiveAccount({store:createAccountStore(client)});
  const api=createAccountApi({authorize:async()=>({owner:true}),manager:()=>({list:async()=>[]}),activeAccount:()=>active});
  return {api,get writes(){return writes;}};
};

test('account API does not claim success for mismatched selected account',async()=>{
  const x=apiFor({data:B,error:null});
  const r=await x.api({method:'POST',path:'/accounts/active',body:{id:A}});
  assert.equal(r.status,503);assert.deepEqual(r.body,{error:'SERVICE_UNAVAILABLE'});
  assert.equal(x.writes,1);
});
test('account API preserves success contract for correct selected account',async()=>{
  const x=apiFor({data:A,error:null});
  const r=await x.api({method:'POST',path:'/accounts/active',body:{id:A}});
  assert.equal(r.status,200);assert.deepEqual(r.body,{id:A});
  assert.equal(x.writes,1);
});
test('unknown or missing active ID never calls the RPC',async()=>{
  const x=apiFor({data:A,error:null});
  for(const id of [null,undefined,'bad']){
    const r=await x.api({method:'POST',path:'/accounts/active',body:{id}});
    assert.equal(r.status,400);assert.deepEqual(r.body,{error:'INVALID_ID'});
  }
  assert.equal(x.writes,0);
});
test('DB diagnostics never leak to account API responses',async()=>{
  const x=apiFor({data:null,error:{message:'secret credential internal DB error'}});
  const r=await x.api({method:'POST',path:'/accounts/active',body:{id:A}});
  assert.equal(r.status,503); assert.deepEqual(r.body,{error:'SERVICE_UNAVAILABLE'});
  assert.doesNotMatch(JSON.stringify(r),/credential|internal DB/i);
});
