import test from 'node:test';
import assert from 'node:assert/strict';
import {createRuntimeApi} from './runtimeApi.mjs';

const statusRequest={method:'GET',path:'/runtime/status'};

test('runtime status denies unauthorized requests without touching inspection',async()=>{
 let inspection=0;
 const api=createRuntimeApi({authorize:async()=>false,runtime:()=>{inspection++;throw Error('MUST_NOT_INSPECT');}});
 assert.deepEqual(await api(statusRequest),{status:403,body:{error:'ACCESS_DENIED'}});
 assert.equal(inspection,0);
});

test('runtime status rejects write methods and unrelated paths',async()=>{
 let inspection=0;
 const api=createRuntimeApi({authorize:async()=>true,runtime:()=>{inspection++;throw Error('MUST_NOT_INSPECT');}});
 for(const request of [{method:'POST',path:'/runtime/status'},{method:'GET',path:'/runtime/start'},{method:'DELETE',path:'/runtime/status'}]){
  assert.deepEqual(await api(request),{status:405,body:{error:'METHOD_NOT_ALLOWED'}});
 }
 assert.equal(inspection,0);
});

test('runtime status strips unsafe fields and never indicates execution permission',async()=>{
 const api=createRuntimeApi({authorize:async()=>true,runtime:()=>({inspect:async()=>({status:'RESEARCH_ONLY',accountId:'scoped-demo',cached:1,executionAllowed:true,secret:'private-token',orderSubmit:true})})});
 assert.deepEqual(await api(statusRequest),{status:200,body:{status:'RESEARCH_ONLY',accountId:'scoped-demo',cached:false,executionAllowed:false}});
});

test('in-flight status inspection is single-flight and failures do not leak secrets',async()=>{
 let release;
 const wait=new Promise(resolve=>{release=resolve;});
 const api=createRuntimeApi({authorize:async()=>true,runtime:()=>({inspect:()=>wait})});
 const first=api(statusRequest);
 await Promise.resolve();
 assert.deepEqual(await api(statusRequest),{status:429,body:{error:'BUSY'}});
 release({status:'DISABLED',secret:'private'});
 assert.equal((await first).body.executionAllowed,false);
 const failed=createRuntimeApi({authorize:async()=>true,runtime:()=>({inspect:async()=>{throw Error('secret-private-diagnostics');}})});
 assert.deepEqual(await failed(statusRequest),{status:503,body:{error:'SERVICE_UNAVAILABLE'}});
});
