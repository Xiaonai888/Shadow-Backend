import test from 'node:test'
import assert from 'node:assert/strict'
import {createSeoJob} from '../src/services/seo/seoJob.service.js'
import {runStorySeoJob} from '../scripts/story-seo-job.mjs'
function setup({drain={status:'done'},publish={status:'published',ackRevision:9,written:1},activation={status:'ready'},prune={status:'done'}}={}){
  const calls=[]
  const job=createSeoJob({maintenance:{async run(input){calls.push(input);if(input.mode==='prune'){if(prune instanceof Error)throw prune;return prune}return input.mode==='drain'?drain:{status:'done'}}},activate:async()=>{calls.push('activate');return activation},getPublisher:async()=>{calls.push('getPublisher');return {async run(mode){calls.push(mode);return publish}}}})
  return {job,calls}
}
test('CLI disabled and invalid modes fail before loading Supabase',async()=>{await assert.rejects(runStorySeoJob('begin',{}),/SEO_JOB_DISABLED/);await assert.rejects(runStorySeoJob('publish-full',{SHADOW_SEO_JOB_ENABLED:'true',SHADOW_SEO_MAINTENANCE_ENABLED:'true'}),/SEO_JOB_PUBLISHER_DISABLED/);await assert.rejects(runStorySeoJob('prune',{}),/SEO_JOB_MODE/)})
test('begin/reconcile/drain do not publish',async()=>{const {job,calls}=setup();for(const mode of ['begin','reconcile','drain'])await job.run(mode);assert.deepEqual(calls.map(x=>[x.mode,x.batchSize,x.maxCalls]),[['begin',100,1],['reconcile',100,4],['drain',100,4]])})
test('activation is separate and reports unmet prerequisites',async()=>{const {job,calls}=setup({activation:{status:'capture_missing'}});assert.deepEqual(await job.run('activate'),{status:'capture_missing'});assert.deepEqual(calls,['activate'])})
test('malformed activation rejected',async()=>{const {job}=setup({activation:{status:'ready',extra:true}});await assert.rejects(job.run('activate'),/ACTIVATION_REPLY/)})
test('budget and busy drains prevent publication',async()=>{for(const status of ['budget','busy']){const {job,calls}=setup({drain:{status}});assert.deepEqual(await job.run('publish-full'),{status:'pending_drain',drainStatus:status});assert.equal(calls.length,2)}})
test('publish full and prune only confirmed acknowledgement',async()=>{const {job,calls}=setup();assert.deepEqual(await job.run('publish-full'),{status:'published',ackRevision:9,written:1,retention:'done'});assert.deepEqual(calls,['getPublisher',{mode:'drain',batchSize:100,maxCalls:4},'full',{mode:'prune',batchSize:100,maxCalls:1,ackRevision:9}])})
test('incremental unchanged skips retention',async()=>{const {job,calls}=setup({publish:{status:'unchanged',ackRevision:9,written:0}});assert.equal((await job.run('publish-incremental')).retention,'skipped');assert.equal(calls.at(-1),'incremental')})
test('CAS conflict or missing initial snapshot never prunes',async()=>{for(const status of ['busy','conflict','full_required']){const {job,calls}=setup({publish:{status}});assert.deepEqual(await job.run('publish-incremental'),{status});assert.equal(calls.at(-1),'incremental')}})
test('invalid acknowledgement rejected before retention',async()=>{const {job,calls}=setup({publish:{status:'published',ackRevision:-1}});await assert.rejects(job.run('publish-full'),/PUBLISH_REPLY/);assert.equal(calls.at(-1),'full')})
test('retention error preserves successful publication',async()=>{const {job}=setup({prune:new Error('DB error')});assert.equal((await job.run('publish-full')).retention,'failed')})
test('concurrent job rejected; lock released after failure',async()=>{let unblock;const pending=new Promise(resolve=>{unblock=resolve});const job=createSeoJob({maintenance:{run:()=>pending},activate:async()=>({status:'ready'}),getPublisher:async()=>null});const first=job.run('drain');assert.deepEqual(await job.run('activate'),{status:'busy'});unblock({status:'done'});await first;await assert.rejects(job.run('publish-full'),/PUBLISHER_DISABLED/);assert.deepEqual(await job.run('activate'),{status:'ready'})})
