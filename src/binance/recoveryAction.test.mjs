import test from 'node:test';
import assert from 'node:assert/strict';
import {createRecoveryAction} from './recoveryAction.mjs';
const req=()=>({method:'POST',path:'/runtime/reconcile',admin:{role:'owner'},query:{},body:{pin:'123456'}});
function setup(runtime,overrides={}){let calls=0;const api=createRecoveryAction({enabled:()=>true,authorize:async()=>true,verifyPin:async()=>({ok:true}),runtime:()=>({run:async()=>{calls++;return runtime();}}),...overrides});return {api,calls:()=>calls};}
test('success exposes no private data or execution permission',async()=>{for(const s of ['CLEAR','RELEASED']){const x=setup(()=>({status:s,executionAllowed:true,secret:'HIDDEN',accountId:'secret-id'}));assert.deepEqual(await x.api(req()),{status:200,body:{status:s,executionAllowed:false}});assert.equal(x.calls(),1);}});
test('unknown runtime status and reconciliation block',async()=>{for(const s of ['RECONCILIATION_REQUIRED','INVALID_RESERVATION','unexpected']){const x=setup(()=>({status:s}));const result=await x.api(req());assert.equal(result.status,409);assert.equal(result.body.executionAllowed,false);}});
test('PIN failure never runs recovery',async()=>{const x=setup(()=>({status:'CLEAR'}),{verifyPin:async()=>({ok:false})});assert.equal((await x.api(req())).status,403);assert.equal(x.calls(),0);});
test('concurrent recovery refused while running',async()=>{let release;const wait=new Promise(r=>{release=r});const x=setup(()=>wait);const first=x.api(req());for(let i=0;i<15&&x.calls()===0;i++)await new Promise(resolve=>setImmediate(resolve));assert.equal(x.calls(),1);assert.equal((await x.api(req())).status,429);release({status:'CLEAR'});assert.equal((await first).status,200);});
test('exception sanitized and lock released',async()=>{let throws=true;const x=setup(()=>{if(throws)throw Error('api_key_secret');return {status:'CLEAR'};});assert.deepEqual(await x.api(req()),{status:503,body:{error:'SERVICE_UNAVAILABLE'}});throws=false;assert.equal((await x.api(req())).status,200);});
test('disabled runtime response is 503',async()=>{const x=setup(()=>({status:'DISABLED'}));assert.deepEqual(await x.api(req()),{status:503,body:{status:'DISABLED',executionAllowed:false}});});
