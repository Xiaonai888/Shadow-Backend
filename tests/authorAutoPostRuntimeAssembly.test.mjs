import {test} from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostMaintenance} from '../src/services/socialMedia/authorAutoPostMaintenance.service.js'
import {createAuthorAutoPostConsentIntegration} from '../src/services/socialMedia/authorAutoPostConsentIntegration.service.js'
import {createAuthorAutoPostRuntimeAssembly} from '../src/services/socialMedia/authorAutoPostRuntimeAssembly.service.js'
import {createAuthorAutoPostRuntime} from '../src/services/socialMedia/authorAutoPostRuntime.service.js'
function fixture(overrides={}){
 let now=1000000;const calls=[]
 const options={scheduler:{run:async()=>calls.push('scan')},consentStore:{expire:async()=>{calls.push('expire');return {state:'idle'}}},worker:{runWorker:async()=>{calls.push('publish');return {state:'idle'}},expireClaim:async()=>calls.push('recover')},admit:()=>({allowed:true}),clock:()=>now,onError:({code})=>calls.push(code),...overrides}
 return {service:createAuthorAutoPostMaintenance(options),calls,advance:ms=>{now+=ms}}
}
test('serial order and expiry throttling',async()=>{const f=fixture();await f.service.runWorker();await f.service.runWorker();assert.deepEqual(f.calls,['scan','expire','publish','scan','publish']);f.advance(300000);await f.service.runWorker();assert.deepEqual(f.calls.slice(-3),['scan','expire','publish'])})
test('recovery delegates',async()=>{const f=fixture();await f.service.expireClaim();assert.deepEqual(f.calls,['recover'])})
test('memory denied makes no calls',async()=>{const f=fixture({admit:()=>({allowed:false})});assert.equal((await f.service.runWorker()).state,'busy');assert.deepEqual(f.calls,[])})
test('scheduler failure does not block publishing',async()=>{const f=fixture({scheduler:{run:async()=>{throw Error()}}});await f.service.runWorker();assert.deepEqual(f.calls,['AUTHOR_AUTO_POST_SCHEDULER_FAILED','expire','publish'])})
test('expiry failure does not block publishing',async()=>{const f=fixture({consentStore:{expire:async()=>{throw Error()}}});await f.service.runWorker();assert.deepEqual(f.calls,['scan','AUTHOR_AUTO_POST_TIKTOK_EXPIRY_FAILED','publish'])})
test('overlap prevented',async()=>{let release;const f=fixture({scheduler:{run:()=>new Promise(r=>{release=r})}});const p=f.service.runWorker();assert.equal((await f.service.runWorker()).state,'busy');release();await p;assert.deepEqual(f.calls,['expire','publish'])})
test('expiry drains backlog without tight loop',async()=>{let n=0;const f=fixture({consentStore:{expire:async()=>{n++;return {state:'ok'}}}});await f.service.runWorker();await f.service.runWorker();assert.equal(n,1);f.advance(10000);await f.service.runWorker();assert.equal(n,2)})
test('consent disabled by default but expiry store available',()=>{const result=createAuthorAutoPostConsentIntegration({db:{rpc:async()=>({data:{state:'idle'}})},env:{}});assert.equal(result.consent,null);assert.equal(typeof result.store.expire,'function')})
test('consent enabled requires verified media base',()=>{assert.throws(()=>createAuthorAutoPostConsentIntegration({db:{rpc:async()=>({})},env:{AUTHOR_AUTO_POST_TIKTOK_CONSENT_ENABLED:'true'}}),/VERIFIED_MEDIA_REQUIRED/)})
test('assembly disabled does not schedule or hit DB',()=>{const service=createAuthorAutoPostRuntimeAssembly({db:{rpc:()=>{throw Error('unexpected rpc')}},plainText:x=>x,providers:{facebook:{publishPage:async()=>{},publishPromotion:async()=>{}}},admit:()=>({allowed:true}),env:{},schedule:()=>{throw Error('unexpected schedule')}});assert.equal(service.start(),false);assert.equal(service.isStarted(),false);assert.equal(service.consent,null)})

function runtimeFixture(){
 const timers=new Map();let id=0,publishes=0,recovers=0,release=null
 const env={AUTHOR_AUTO_POST_WORKER_ENABLED:'true',SOCIAL_MEDIA_TOKEN_KEY:'a'.repeat(64),SOCIAL_META_GRAPH_VERSION:'v22.0',SOCIAL_META_APP_SECRET:'test-secret'}
 const worker={expireClaim:async()=>{recovers++},runWorker:()=>{publishes++;return new Promise(r=>{release=r})}}
 const runtime=createAuthorAutoPostRuntime({worker,env,admit:()=>({allowed:true}),clock:()=>1000000,schedule:(fn,delay)=>{const n=++id;timers.set(n,{fn,delay});return n},cancel:n=>timers.delete(n)})
 const fire=()=>{const [n,item]=[...timers][0]||[];assert.ok(item,'timer expected');timers.delete(n);return item.fn()}
 return {runtime,timers,fire,finish:()=>{assert.ok(release);release({state:'idle'})},counts:()=>({publishes,recovers})}
}

test('runtime retains wake during an active publish without duplicating the current job',async()=>{
 const f=runtimeFixture();assert.equal(f.runtime.start(),true)
 f.fire();await new Promise(r=>setImmediate(r))
 assert.deepEqual(f.counts(),{publishes:1,recovers:1})
 assert.equal(f.runtime.wake(),true);assert.equal(f.runtime.wake(),true)
 assert.equal(f.timers.size,0)
 f.finish();await new Promise(r=>setImmediate(r))
 assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,1000)
 f.runtime.stop()
})

test('stop and restart during active publish cannot arm two workers',async()=>{
 const f=runtimeFixture();f.runtime.start();f.fire();await new Promise(r=>setImmediate(r))
 f.runtime.stop();f.runtime.start();assert.equal(f.timers.size,0)
 f.finish();await new Promise(r=>setImmediate(r))
 assert.equal(f.timers.size,1);assert.equal([...f.timers.values()][0].delay,1000)
 f.runtime.stop();assert.equal(f.timers.size,0)
})
