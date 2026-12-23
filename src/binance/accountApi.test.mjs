import test from 'node:test';
import assert from 'node:assert/strict';
import {createAccountApi} from './accountApi.mjs';
import {createDemoAccountProbe} from './demoAccountProbe.mjs';
test('unauthorized request never accesses manager',async()=>{const api=createAccountApi({authorize:async()=>null,manager:()=>{throw Error('unexpected')}});assert.equal((await api({method:'GET'})).status,403)});
test('authorized list and add',async()=>{const api=createAccountApi({authorize:async()=>({}),manager:()=>({list:async()=>[],add:async()=>({id:'demo'})})});assert.deepEqual((await api({method:'GET'})).body,{accounts:[]});assert.equal((await api({method:'POST',path:'/accounts'})).status,201)});
test('probe uses fixed testnet host and signed request',async()=>{const probe=createDemoAccountProbe({clock:()=>123,fetcher:async(url,options)=>{assert.equal(new URL(url).hostname,'testnet.binance.vision');assert.match(url,/signature=[a-f0-9]{64}$/);assert.equal(options.redirect,'error');return {ok:true,json:async()=>({accountType:'SPOT',canTrade:true,balances:[]})}}});assert.equal(await probe({apiKey:'a',secret:'b'}),true)});
test('probe rejects failed connection',async()=>{assert.equal(await createDemoAccountProbe({fetcher:async()=>({ok:false})})({apiKey:'a',secret:'b'}),false)});
