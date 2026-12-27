import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecoveryAction} from './recoveryAction.mjs';

const request=()=>({method:'POST',path:'/runtime/reconcile',admin:{role:'owner'},query:{},body:{pin:'123456'}});
function setup({enabled=()=>true,authorize=async()=>true,verifyPin=async()=>({ok:true}),run=async()=>({status:'CLEAR'})}={}){
 let calls=0,pins=0,auths=0;
 const handler=createRecoveryAction({enabled,authorize:async req=>{auths++;return authorize(req);},verifyPin:async(req,pin)=>{pins++;return verifyPin(req,pin);},runtime:()=>({run:async()=>{calls++;return run();}})});
 return {handler,calls:()=>calls,pins:()=>pins,auths:()=>auths};
}

test('disabled recovery blocks before authorization or passkey',async()=>{
 const f=setup({enabled:()=>false});
 assert.deepEqual(await f.handler(request()),{status:503,body:{error:'RECOVERY_DISABLED'}});
 assert.deepEqual([f.auths(),f.pins(),f.calls()],[0,0,0]);
});

test('non-owner and missing grant cannot invoke reconciliation',async()=>{
 const denied=setup({authorize:async()=>false});
 assert.equal((await denied.handler(request())).status,403);
 assert.equal(denied.pins(),0);assert.equal(denied.calls(),0);
 const staff=setup();
 assert.equal((await staff.handler({...request(),admin:{role:'staff'}})).status,403);
 assert.equal(staff.auths(),0);assert.equal(staff.pins(),0);assert.equal(staff.calls(),0);
});

test('recovery rejects injected request fields and wrong passkey without runtime calls',async()=>{
 const f=setup();
 for(const req of [
  {...request(),method:'GET'},
  {...request(),body:{pin:'123456',executionAllowed:true}},
  {...request(),body:{pin:'12345'}},
  {...request(),query:{force:true}}
 ])assert.notEqual((await f.handler(req)).status,200);
 assert.equal(f.pins(),0);assert.equal(f.calls(),0);
 const wrong=setup({verifyPin:async()=>({ok:false})});
 assert.equal((await wrong.handler(request())).status,403);
 assert.equal(wrong.calls(),0);
});

test('revocation while verifying passkey blocks runtime and sanitized successful response',async()=>{
 let enabled=true;
 const f=setup({enabled:()=>enabled,verifyPin:async()=>{enabled=false;return {ok:true};}});
 assert.deepEqual(await f.handler(request()),{status:503,body:{error:'RECOVERY_DISABLED'}});
 assert.equal(f.calls(),0);
 const success=setup({run:async()=>({status:'RELEASED',executionAllowed:true,credentials:'NEVER_RETURN'})});
 assert.deepEqual(await success.handler(request()),{status:200,body:{status:'RELEASED',executionAllowed:false}});
 assert.equal(success.calls(),1);
});
