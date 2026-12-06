import test from 'node:test'
import assert from 'node:assert/strict'
import { validateMaintenanceJob, validateMaintenanceReply } from '../src/services/seo/seoMaintenancePolicy.service.js'
import { createSeoMaintenanceSource } from '../src/services/seo/seoMaintenanceSource.service.js'
import { createSeoMaintenanceRunner } from '../src/services/seo/seoMaintenanceRunner.service.js'
import { createSeoMaintenanceRuntime } from '../src/services/seo/seoMaintenanceRuntime.service.js'
const drain = (pending=true, revision=1) => ({status:'processed',kind:'story',processed:2,changed:1,revision,pending})
function fake(...replies) {
 const calls=[]
 return {calls,rpc(name,args){calls.push({name,args}); return {abortSignal(signal){assert.ok(signal instanceof AbortSignal);return Promise.resolve(replies.shift())}}}}
}
test('job bounds and explicit pruning ack',()=>{
 assert.deepEqual(validateMaintenanceJob({mode:'drain'}),{mode:'drain',batchSize:100,maxCalls:2})
 for(const job of [{mode:'x'},{mode:'drain',batchSize:501},{mode:'drain',maxCalls:5},{mode:'prune'},{mode:'prune',ackRevision:-1},{mode:'drain',ackRevision:1}]) assert.throws(()=>validateMaintenanceJob(job))
 assert.equal(validateMaintenanceJob({mode:'begin',maxCalls:4}).maxCalls,1)
})
test('strict response counters, field allowlist and ack',()=>{
 for(const r of [{...drain(),processed:501},{...drain(),changed:3},{...drain(),secret:'x'},{...drain(),revision:-1},{...drain(),pending:1}]) assert.throws(()=>validateMaintenanceReply('drain',r,100))
 assert.throws(()=>validateMaintenanceReply('prune',{status:'pruned',deleted:1,floor:9},100,8))
 assert.deepEqual(validateMaintenanceReply('prune',{status:'idle',deleted:0,floor:9},100,8),{status:'idle',deleted:0,floor:9})
})
test('RPC contract, one bounded read per call',async()=>{
 const db=fake({data:drain(false)},{data:{status:'started'}},{data:{status:'done'}},{data:{status:'pruned',deleted:1,floor:7}})
 const s=createSeoMaintenanceSource(db)
 await s.execute({mode:'drain',batchSize:42});await s.execute({mode:'begin'});await s.execute({mode:'reconcile'});await s.execute({mode:'prune',ackRevision:7})
 assert.deepEqual(db.calls,[{name:'shadow_seo_drain_queue_v1',args:{p_limit:42}},{name:'shadow_seo_begin_reconcile_v1',args:{}},{name:'shadow_seo_reconcile_page_v1',args:{p_limit:100}},{name:'shadow_seo_prune_journal_v1',args:{p_ack_revision:7,p_limit:100}}])
})
test('database errors sanitized, no retry',async()=>{
 const db=fake({error:{message:'private database details'}})
 await assert.rejects(createSeoMaintenanceSource(db).execute({mode:'drain'}),{code:'SEO_MAINTENANCE_UNAVAILABLE',message:'SEO_MAINTENANCE_UNAVAILABLE'})
 assert.equal(db.calls.length,1)
})
test('source concurrent work rejected',async()=>{
 let resolve;const db={rpc(){return {abortSignal(){return new Promise(r=>{resolve=r})}}}}
 const s=createSeoMaintenanceSource(db);const first=s.execute({mode:'drain'});await assert.rejects(s.execute({mode:'drain'}),{code:'SEO_MAINTENANCE_BUSY'});resolve({data:{status:'idle'}});await first
})
test('drain ends on idle or pending false',async()=>{
 let calls=0;const r=createSeoMaintenanceRunner({source:{async execute(){calls++;return drain(calls===1,calls)}}})
 const out=await r.run({mode:'drain',maxCalls:4});assert.equal(out.status,'done');assert.equal(out.calls,2);assert.equal(out.processed,4);assert.equal(out.changed,2)
})
test('hard RPC budget and no automatic restart',async()=>{
 const modes=[];const r=createSeoMaintenanceRunner({source:{async execute(job){modes.push(job.mode);return {status:'stories',processed:1,changed:0,revision:1}}}})
 assert.equal((await r.run({mode:'reconcile',maxCalls:4})).status,'budget');assert.deepEqual(modes,Array(4).fill('reconcile'))
})
test('busy reply stops and never retries',async()=>{
 let calls=0;const r=createSeoMaintenanceRunner({source:{async execute(){calls++;return {status:'busy'}}}})
 assert.equal((await r.run({mode:'drain'})).status,'busy');assert.equal(calls,1)
})
test('clock budget avoids starting another request',async()=>{
 let time=0;const r=createSeoMaintenanceRunner({now:()=>time,source:{async execute(){time+=36_000;return drain()}}})
 assert.equal((await r.run({mode:'drain',maxCalls:4})).calls,1)
})
test('runner concurrent call rejected and error releases lock',async()=>{
 let reject;const r=createSeoMaintenanceRunner({source:{execute(){return new Promise((_,r)=>{reject=r})}}})
 const p=r.run({mode:'drain'});assert.equal((await r.run({mode:'drain'})).status,'busy');reject(Error('test'));await assert.rejects(p);const next=r.run({mode:'drain'});reject(Error('test2'));await assert.rejects(next)
})
test('disabled by default with zero database calls',async()=>{
 const db=fake();const runtime=createSeoMaintenanceRuntime({supabase:db,env:{}});assert.equal(runtime.enabled,false);await assert.rejects(runtime.run({mode:'drain'}),{code:'SEO_MAINTENANCE_DISABLED'});assert.equal(db.calls.length,0)
})
test('enabled runtime still does no work until explicitly invoked',async()=>{
 const db=fake({data:{status:'idle'}});const runtime=createSeoMaintenanceRuntime({supabase:db,env:{SHADOW_SEO_MAINTENANCE_ENABLED:'true'}});assert.equal(db.calls.length,0);assert.equal((await runtime.run({mode:'drain'})).status,'done');assert.equal(db.calls.length,1)
})
