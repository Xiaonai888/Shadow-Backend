import test from 'node:test';
import assert from 'node:assert/strict';
import {createHostBridge} from './hostBridge.mjs';
test('active account scopes reads and cache; missing selection denies',async()=>{
 let id='a';const calls=[];const now=1700000000000;
 const bridge=createHostBridge({accountId:'anchor',clock:()=>now,verifyPin:async()=>({ok:true}),resolveAccount:async()=>({id}),client:{schema:()=>({rpc:async(_,args)=>{calls.push(args.p_account);return {data:[{account_id:args.p_account,symbol:args.p_account}],error:null};}})}});
 const req={admin:{role:'owner',admin_id:'owner',exp:now/1000+3600},headers:{authorization:'Bearer token'},body:{pin:'123456'}};
 const unlocked=await bridge.unlock(req);assert.equal(unlocked.status,200);req.headers['x-binance-grant']=unlocked.body.grant;Object.assign(req,{method:'GET',path:'/decisions',query:{}});
 assert.equal((await bridge.read(req)).body.rows[0].symbol,'a');id='b';assert.equal((await bridge.read(req)).body.rows[0].symbol,'b');id='a';assert.equal((await bridge.read(req)).body.rows[0].symbol,'a');assert.deepEqual(calls,['a','b']);id=null;assert.equal((await bridge.read(req)).status,403);delete req.headers['x-binance-grant'];assert.equal((await bridge.read(req)).status,403);
});
