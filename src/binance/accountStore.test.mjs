import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountStore} from './accountStore.mjs';
const id='12345678-1234-1234-1234-123456789abc';
const setup=(reply)=>{const calls=[];return {calls,store:createAccountStore({schema:()=>({rpc:async(...args)=>{calls.push(args);return reply;},from:()=>{throw Error('unexpected table access');}})})};};
test('add uses atomic RPC',async()=>{const x=setup({data:true});await x.store.insert({id,name:'Demo',credentials:'sealed'});assert.deepEqual(x.calls,[['binance_bot_add_account',{p_id:id,p_name:'Demo',p_credentials:'sealed'}]]);});
test('database limit propagated',async()=>{const x=setup({error:{message:'ACCOUNT_LIMIT'}});await assert.rejects(x.store.insert({id}),/ACCOUNT_LIMIT/);});
test('account switch busy propagated',async()=>{const x=setup({error:{message:'ACCOUNT_BUSY'}});await assert.rejects(x.store.selectActive(id),/ACCOUNT_BUSY/);});
test('unknown errors sanitized',async()=>{const x=setup({error:{message:'private details'}});await assert.rejects(x.store.selectActive(id),/^Error: ACCOUNT_STORE_FAILED$/);});
test('invalid UUID rejected before database access',async()=>{await assert.rejects(setup({}).store.disconnect('-'.repeat(36)),/INVALID_ID/);});
test('false RPC result fails closed',async()=>{await assert.rejects(setup({data:false}).store.insert({id}),/ACCOUNT_STORE_FAILED/);});

test('null or malformed active account result cannot report success',async()=>{
  for(const data of [null,false,'not-uuid','00000000-0000-4000-8000-000000000000']){
    const x=setup({data,error:null});
    await assert.rejects(x.store.selectActive(id),/^Error: ACCOUNT_STORE_FAILED$/);
  }
});
test('valid active selection requires exact target account',async()=>{
  const x=setup({data:id.toUpperCase(),error:null});
  assert.equal(await x.store.selectActive(id),id.toUpperCase());
  assert.deepEqual(x.calls,[['binance_bot_select_account',{p_id:id}]]);
});
test('invalid active selection ID never touches the database',async()=>{
  const x=setup({data:id});
  await assert.rejects(x.store.selectActive('wrong'),/^Error: INVALID_ID$/);
  assert.equal(x.calls.length,0);
});
test('missing transport data fails closed',async()=>{
  const x=setup({error:null});
  await assert.rejects(x.store.selectActive(id),/^Error: ACCOUNT_STORE_FAILED$/);
});
