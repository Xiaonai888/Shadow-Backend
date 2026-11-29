import test from 'node:test'
import assert from 'node:assert/strict'
import {createAuthorAutoPostSchedulerStore} from '../src/services/socialMedia/authorAutoPostSchedulerStore.service.js'
import {createAuthorAutoPostScheduler} from '../src/services/socialMedia/authorAutoPostScheduler.service.js'
import {authorAutoPostNextScan} from '../src/services/socialMedia/authorAutoPostSchedulePolicy.service.js'
const env={AUTHOR_AUTO_POST_WORKER_ENABLED:'true',AUTHOR_AUTO_POST_SCHEDULER_ENABLED:'true'}
const ok={state:'ok',scanned:5,queued:2,skipped:3,more:true}
test('RPC contract',async()=>{const store=createAuthorAutoPostSchedulerStore({db:{rpc:async(name,args)=>{assert.equal(name,'author_auto_post_schedule_batch_v1');assert.deepEqual(args,{p_mode:'update'});return {data:ok}}}});assert.deepEqual(await store.scan('update'),ok)})
test('invalid results rejected',async()=>{const s=createAuthorAutoPostSchedulerStore({db:{rpc:async()=>({data:{...ok,queued:4}})}});await assert.rejects(s.scan('promotion'));await assert.rejects(s.scan('x'))})
test('fair mode scheduling and wake',async()=>{let now=1,wake=0;const seen=[];const s=createAuthorAutoPostScheduler({store:{scan:async m=>{seen.push(m);return ok}},env,admit:()=>({allowed:true}),clock:()=>now,onQueued:n=>wake+=n});await s.run();await s.run();assert.equal((await s.run()).state,'idle');now+=10000;await s.run();assert.deepEqual(seen,['update','promotion','update']);assert.equal(wake,6)})
test('disabled and memory checks',async()=>{const deps={store:{scan:async()=>assert.fail()},admit:()=>({allowed:false})};assert.equal((await createAuthorAutoPostScheduler({...deps,env:{}}).run()).state,'disabled');assert.equal((await createAuthorAutoPostScheduler({...deps,env}).run()).state,'memory_busy')})
test('overlapping scans blocked',async()=>{let release;const s=createAuthorAutoPostScheduler({store:{scan:()=>new Promise(r=>release=r)},env,admit:()=>({allowed:true})});const pending=s.run();assert.equal((await s.run()).state,'busy');release({state:'idle'});await pending})
test('failure backoff and safe report',async()=>{let now=0;const reports=[];const s=createAuthorAutoPostScheduler({store:{scan:async()=>{throw new Error('secret')}},env,admit:()=>({allowed:true}),clock:()=>now,onError:r=>reports.push(r)});assert.equal((await s.run()).state,'error');assert.equal((await s.run()).state,'error');assert.equal((await s.run()).state,'idle');now=60000;assert.equal((await s.run()).state,'error');assert.equal(reports[0].code,'AUTHOR_AUTO_POST_SCHEDULER_SCAN_FAILED')})
test('scan backoff bounds',()=>{assert.equal(authorAutoPostNextScan(ok),10000);assert.equal(authorAutoPostNextScan({state:'idle'}),300000);assert.equal(authorAutoPostNextScan(null,10),300000)})
