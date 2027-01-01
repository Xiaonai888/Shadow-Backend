import test from 'node:test';import assert from 'node:assert/strict';import {createPublishWorker} from './publishWorker.js';import {createFacebookTextPublisher} from './facebookTextPublisher.js';
const env={ADMIN_AI_CONTENT_ENABLED:'true',ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED:'true'};
const job={id:'j',attempt_id:'a',connection_id:'c',language:'km',image_key:null,message:'hello'};
function fixture(publish,flags=env){let calls=[],claimed=false;const worker=createPublishWorker({env:flags,publish,store:{async claim(){calls.push('claim');if(claimed)return null;claimed=true;return job;},async finish(...args){calls.push(args);}}});return {worker,calls};}
test('default off',async()=>{const f=fixture(()=>{},{});assert.deepEqual(await f.worker.tick(),{skipped:true});assert.equal(f.calls.length,0);});
test('success once',async()=>{const f=fixture(async()=>({id:'123_456'}));assert.equal((await f.worker.tick()).outcome,'PUBLISHED');assert.deepEqual(f.calls[1],['j','a','PUBLISHED','123_456']);assert.deepEqual(await f.worker.tick(),{empty:true});});
test('ambiguous never retry',async()=>{const f=fixture(async()=>{throw Error()});assert.equal((await f.worker.tick()).outcome,'UNKNOWN');assert.deepEqual(await f.worker.tick(),{empty:true});});
test('single flight',async()=>{const f=fixture(async()=>({id:'123'}));const p=f.worker.tick();assert.deepEqual(await f.worker.tick(),{skipped:true});await p;});
test('text publisher uses exact page and bearer',async()=>{const p=createFacebookTextPublisher({graphVersion:'v24.0',resolveCredentials:async()=>({connectionId:'c',language:'km',externalId:'123',token:'fake'}),fetchImpl:async(url,o)=>{assert.equal(url,'https://graph.facebook.com/v24.0/123/feed');assert.equal(o.headers.Authorization,'Bearer fake');assert.equal(o.body.get('message'),'hello');return {ok:true,json:async()=>({id:'123_456'})}}});assert.equal((await p(job)).id,'123_456');await assert.rejects(p({...job,image_key:'image'}));});
test('wrong mapping blocks fetch',async()=>{const p=createFacebookTextPublisher({graphVersion:'v24.0',resolveCredentials:async()=>({connectionId:'other'}),fetchImpl:()=>assert.fail()});await assert.rejects(p(job));});


test('disabled while credentials await never calls Graph API',async()=>{
 let unblock;const held=new Promise(resolve=>unblock=resolve);
 let requests=0,resolves=0,allow=true;
 const publisher=createFacebookTextPublisher({graphVersion:'v24.0',canPublish:()=>allow,
   resolveCredentials:async()=>{resolves++;await held;return {connectionId:'c',language:'km',externalId:'123',token:'fake'}},
   fetchImpl:async()=>{requests++;return {ok:true,json:async()=>({id:'123'})}}});
 const attempt=publisher(job);
 await Promise.resolve();
 assert.equal(resolves,1);
 allow=false;unblock();
 await assert.rejects(attempt,/AIC_PUBLISH_DISABLED/);
 assert.equal(requests,0);
});

test('publish guard denies before reading credentials',async()=>{
 let credentials=0,requests=0;
 const publisher=createFacebookTextPublisher({graphVersion:'v24.0',canPublish:()=>false,
   resolveCredentials:async()=>{credentials++;throw Error('should not reach')},
   fetchImpl:async()=>{requests++;throw Error('should not reach')}});
 await assert.rejects(publisher(job),/AIC_PUBLISH_DISABLED/);
 assert.equal(credentials,0);assert.equal(requests,0);
});


test('enabled publish runtime rejects missing token vault key or Graph version',async()=>{
 const {createContentRuntime}=await import('./runtime.js');
 const db={from(){return {}},rpc(){return {}}};
 const env={ADMIN_AI_CONTENT_ENABLED:'true',ADMIN_AI_CONTENT_PUBLISH_WORKER_ENABLED:'true'};
 assert.throws(()=>createContentRuntime({db,env,decryptToken:()=> 'token'}),/AIC_PUBLISH_CONFIG_NOT_READY/);
 assert.throws(()=>createContentRuntime({db,env:{...env,SOCIAL_META_GRAPH_VERSION:'v24.0',SOCIAL_MEDIA_TOKEN_KEY:'invalid'},decryptToken:()=> 'token'}),/AIC_PUBLISH_CONFIG_NOT_READY/);
});
