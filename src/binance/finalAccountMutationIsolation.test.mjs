import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountApi} from './accountApi.mjs';

const methods=[
 {method:'GET',path:'/accounts'},
 {method:'POST',path:'/accounts',body:{name:'demo'}},
 {method:'GET',path:'/accounts/active'},
 {method:'POST',path:'/accounts/active',body:{id:'demo'}},
 {method:'POST',path:'/accounts/disconnect',body:{id:'demo'}}
];

test('all account list, create, selection and disconnect routes deny without touching dependencies',async()=>{
 let touched=0;
 const api=createAccountApi({authorize:async()=>false,manager:()=>{touched++;throw Error('MUST_NOT_READ');},activeAccount:()=>{touched++;throw Error('MUST_NOT_SELECT');}});
 for(const req of methods)assert.deepEqual(await api(req),{status:403,body:{error:'ACCESS_DENIED'}});
 assert.equal(touched,0);
});

test('account selection failures never leak database diagnostics',async()=>{
 const api=createAccountApi({authorize:async()=>true,manager:()=>{throw Error('NOT_NEEDED');},activeAccount:()=>({select:async()=>{throw Error('private-vault-material');}})});
 assert.deepEqual(await api({method:'POST',path:'/accounts/active',body:{id:'demo'}}),{status:503,body:{error:'SERVICE_UNAVAILABLE'}});
});

test('authorization saturation denies the fifth call and drains cleanly',async()=>{
 let entered=0,release;
 const waiting=new Promise(resolve=>{release=resolve;});
 const api=createAccountApi({authorize:async()=>{entered++;await waiting;return false;},manager:()=>{throw Error('MUST_NOT_READ');}});
 const pending=Array.from({length:4},()=>api({method:'GET',path:'/accounts'}));
 assert.equal(entered,4);
 assert.deepEqual(await api({method:'GET',path:'/accounts'}),{status:429,body:{error:'BUSY'}});
 release();
 assert.deepEqual((await Promise.all(pending)).map(r=>r.status),[403,403,403,403]);
 assert.deepEqual(await api({method:'GET',path:'/accounts'}),{status:403,body:{error:'ACCESS_DENIED'}});
});
