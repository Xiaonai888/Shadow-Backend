import test from 'node:test';
import assert from 'node:assert/strict';
import {createDemoAuthenticatedPreviewHost} from './demoAuthenticatedPreviewHost.mjs';
const secret=Buffer.alloc(32,1).toString('base64');
const now=1700000000000;
const env=()=>({SHADOW_BINANCE_WORKER_SECRET:secret,SHADOW_BINANCE_WORKER_ENABLED:'true',SHADOW_BINANCE_DEMO_ENABLED:'true'});
const request=()=>({method:'POST',authorization:`Bearer ${secret}`,body:{mode:'SPOT_DEMO',scheduledTime:now}});
test('authentication precedes runtime',async()=>{
 let calls=0;const host=createDemoAuthenticatedPreviewHost({env:env(),clock:()=>now,runtime:{tick:async()=>{calls++;}}});
 assert.equal((await host({...request(),authorization:'bad'})).status,401);assert.equal(calls,0);
});
test('disabled host does not run',async()=>{
 const e=env();e.SHADOW_BINANCE_DEMO_ENABLED='false';const host=createDemoAuthenticatedPreviewHost({env:e,clock:()=>now,runtime:{tick:async()=>assert.fail()}});
 assert.equal((await host(request())).body.status,'DISABLED');
});
test('overlap blocked and output sanitized',async()=>{
 let release;const pending=new Promise(r=>release=r);const host=createDemoAuthenticatedPreviewHost({env:env(),clock:()=>now,runtime:{tick:()=>pending}});
 const first=host(request());assert.equal((await host(request())).status,409);release({researchOnly:true,executionAllowed:false,secret:'hidden'});const result=await first;assert.equal(result.body.status,'PREVIEW_RETURNED');assert.equal(result.body.secret,undefined);
});
test('unsafe result rejected',async()=>{
 const host=createDemoAuthenticatedPreviewHost({env:env(),clock:()=>now,runtime:{tick:async()=>({executionAllowed:true})}});assert.equal((await host(request())).status,503);
});
