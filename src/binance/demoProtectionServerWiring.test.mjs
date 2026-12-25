import test from 'node:test';
import assert from 'node:assert/strict';
import {wireDemoProtectionServer} from './demoProtectionServerWiring.mjs';
const id='12345678-1234-1234-1234-123456789abc';
const scope={accountId:id,reservationId:'shd_'+'a'.repeat(32),symbol:'BTCUSDT'};
function setup(env={},active=id){let route,reads=0;const gate=()=>{},limiter=()=>{};const router={post(...args){route=args;}};const deps={router,gate,limiter,env,authorize:async()=>true,verifyPin:async()=>({ok:true}),resolveActiveAccount:async()=>({id:active}),clock:()=>10000,fetcher:()=>{throw Error('unexpected market');},client:{schema(){return {async rpc(){reads++;return {data:{...scope,mode:'SPOT_DEMO',status:'NOT_FOUND',researchOnly:true,executionAllowed:false,at:10000}};}};}}};const handle=wireDemoProtectionServer(deps);return {deps,handle,route,reads:()=>reads,async call(overrides={}){let result;const res={setHeader(){},status(n){result={status:n};return this;},json(body){result.body=body;return this;}};await route[3]({method:'POST',admin:{role:'owner'},body:{...scope,pin:'1234'},...overrides},res);return result;}};}
const on=()=>({SHADOW_BINANCE_DEMO_ENABLED:'true',BINANCE_DEMO_PROTECTION_PREVIEW:'true'});
test('mount order and duplicate prevention',()=>{const s=setup();assert.deepEqual(s.route.slice(0,3),['/runtime/protection/preview',s.deps.limiter,s.deps.gate]);assert.throws(()=>wireDemoProtectionServer(s.deps),/ALREADY_MOUNTED/);});
test('disabled by default without database reads',async()=>{const s=setup();assert.equal((await s.call()).status,503);assert.equal(s.reads(),0);});
test('non-owner denied',async()=>{const s=setup(on());assert.equal((await s.call({admin:{role:'reader'}})).status,403);assert.equal(s.reads(),0);});
test('wrong active account denied',async()=>{const s=setup(on(),null);assert.equal((await s.call()).status,403);assert.equal(s.reads(),0);});
test('authorized preview remains non-executable',async()=>{const s=setup(on());assert.deepEqual(await s.call(),{status:200,body:{status:'NOT_FOUND',researchOnly:true,executionAllowed:false}});assert.equal(s.reads(),1);});
