import test from 'node:test';
import assert from 'node:assert/strict';
import {createHostBridge} from './hostBridge.mjs';

function fixture(){
 let reads=0,pins=0;
 const bridge=createHostBridge({
  accountId:'spot-demo',clock:()=>1000,
  resolveAccount:async()=>({id:'spot-demo'}),
  verifyPin:async(_req,pin)=>{pins++;return {ok:pin==='123456'};},
  client:{schema:()=>({rpc:async()=>{reads++;return {data:[]};}})}
 });
 const request=()=>({admin:{role:'owner',admin_id:'owner-1',exp:1000},headers:{authorization:'Bearer owner-token'},body:{pin:'123456'},method:'GET',path:'/reports',query:{}});
 return {bridge,request,pins:()=>pins,reads:()=>reads};
}

test('extra unlock fields are rejected before passkey verification',async()=>{
 const f=fixture(),req=f.request();
 assert.deepEqual(await f.bridge.unlock({...req,body:{pin:'123456',executionAllowed:true}}),{status:403,body:{error:'ACCESS_DENIED'}});
 assert.equal(f.pins(),0);
 assert.equal(f.reads(),0);
});

test('a valid grant is scoped to the original owner session and never authorizes a different token',async()=>{
 const f=fixture(),req=f.request();
 const unlocked=await f.bridge.unlock(req);
 assert.equal(unlocked.status,200);
 const headers={...req.headers,'x-binance-grant':unlocked.body.grant};
 const granted={...req,headers};
 assert.equal((await f.bridge.read(granted)).status,200);
 assert.equal((await f.bridge.read({...granted,headers:{...headers,authorization:'Bearer other-token'}})).status,403);
 assert.equal((await f.bridge.read({...granted,admin:{...req.admin,role:'staff'}})).status,403);
 assert.equal(f.reads(),1);
});

test('invalid owner session or expired owner session cannot unlock',async()=>{
 for(const change of [req=>({...req,admin:{...req.admin,exp:1}}),req=>({...req,admin:{...req.admin,role:'admin'}}),req=>({...req,headers:{authorization:'Bearer '}})]){
  const f=fixture(),req=change(f.request());
  assert.equal((await f.bridge.unlock(req)).status,403);
  assert.equal(f.pins(),0);
  assert.equal(f.reads(),0);
 }
});
