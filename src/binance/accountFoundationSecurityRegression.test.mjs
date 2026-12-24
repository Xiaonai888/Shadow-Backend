import test from 'node:test';
import assert from 'node:assert/strict';
import { createAccountApi } from './accountApi.mjs';
import { createAccountManager } from './accountManager.mjs';
import { createAccountVault } from './accountVault.mjs';

const input={name:'Demo',apiKey:'fake_key',secret:'fake_secret',environment:'SPOT_DEMO'};

test('missing owner grant denies account mutation before any manager/DB call', async () => {
  let accesses = 0;
  const api = createAccountApi({authorize:async()=>false,manager:()=>{accesses++;throw Error('SHOULD_NOT_RUN');},activeAccount:()=>{accesses++;throw Error('SHOULD_NOT_RUN');}});
  for(const [method,path] of [['GET','/accounts'],['POST','/accounts'],['POST','/accounts/active'],['POST','/accounts/disconnect']]) {
    const r = await api({method,path,body:input});
    assert.equal(r.status,403); assert.deepEqual(r.body,{error:'ACCESS_DENIED'});
  }
  assert.equal(accesses,0);
});

test('client receives only stable account errors, never DB secret strings', async()=>{
  const api=createAccountApi({authorize:async()=>true,manager:()=>({
    add:async()=>{throw Error('db: sensitive internal diagnostic and ciphertext');},
    disconnect:async()=>{throw Error('ACCOUNT_BUSY');},
    list:async()=>{throw Error('ACCOUNT_LIMIT');},
  })});
  const cases=[
    [{method:'POST',path:'/accounts',body:input},503,'SERVICE_UNAVAILABLE'],
    [{method:'POST',path:'/accounts/disconnect',body:{id:'id'}},409,'ACCOUNT_BUSY'],
    [{method:'GET',path:'/accounts'},409,'ACCOUNT_LIMIT'],
  ];
  for(const [req,status,error] of cases){const r=await api(req);assert.equal(r.status,status);assert.deepEqual(r.body,{error});assert.doesNotMatch(JSON.stringify(r.body),/ciphertext|diagnostic|sensitive/);}
});

test('API caps in-flight calls at four while authorization is unresolved',async()=>{
  let release; const hold = new Promise(resolve=>release=resolve);
  let entered=0;
  const api=createAccountApi({authorize:async()=>{entered++;await hold;return false;},manager:()=>{throw Error('SHOULD_NOT_RUN');}});
  const inFlight=Array.from({length:4},()=>api({method:'GET',path:'/accounts'}));
  const fifth=await api({method:'GET',path:'/accounts'});
  assert.equal(fifth.status,429); assert.deepEqual(fifth.body,{error:'BUSY'});
  assert.equal(entered,4);
  release();
  assert.deepEqual((await Promise.all(inFlight)).map(x=>x.status),[403,403,403,403]);
});

test('live credentials are refused before probe, and stored ciphertext cannot be opened with another account id',async()=>{
  let probes=0,writes=0;
  const vault=createAccountVault('ac'.repeat(32));
  const manager=createAccountManager({vault,store:{list:async()=>[],insert:async()=>{writes++;}},probe:async()=>{probes++;return true;}});
  await assert.rejects(manager.add({...input,environment:'LIVE'}),/INVALID_ACCOUNT/);
  assert.equal(probes,0);assert.equal(writes,0);
  const sealed=vault.seal('account-A',{apiKey:'example',secret:'not-a-real-key'});
  assert.throws(()=>vault.open('account-B',sealed));
  assert.throws(()=>vault.open('account-A',sealed.slice(0,-2)+'ab'));
});
