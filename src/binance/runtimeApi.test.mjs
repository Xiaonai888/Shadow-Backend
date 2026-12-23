import test from 'node:test';
import assert from 'node:assert/strict';
import {createRuntimeApi} from './runtimeApi.mjs';
const req={method:'GET',path:'/runtime/status'};
test('unauthorized cannot probe',async()=>{const api=createRuntimeApi({authorize:async()=>false,runtime:()=>{throw Error('unexpected')}});assert.equal((await api(req)).status,403)});
test('rejects mutation',async()=>{const api=createRuntimeApi({authorize:async()=>true});assert.equal((await api({...req,method:'POST'})).status,405)});
test('allowlisted response never permits execution',async()=>{const api=createRuntimeApi({authorize:async()=>true,runtime:()=>({inspect:async()=>({status:'PREVIEW_READY',accountId:'a',secret:'hidden',executionAllowed:true})})});assert.deepEqual((await api(req)).body,{status:'PREVIEW_READY',accountId:'a',cached:false,executionAllowed:false})});
test('concurrent probe rejected',async()=>{let release;const wait=new Promise(r=>release=r);const api=createRuntimeApi({authorize:async()=>true,runtime:()=>({inspect:()=>wait})});const first=api(req);await Promise.resolve();assert.equal((await api(req)).status,429);release({status:'DISABLED'});assert.equal((await first).status,200)});
test('errors sanitized',async()=>{const api=createRuntimeApi({authorize:async()=>true,runtime:()=>{throw Error('secret')}});assert.deepEqual(await api(req),{status:503,body:{error:'SERVICE_UNAVAILABLE'}})});
