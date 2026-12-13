import test from 'node:test'
import assert from 'node:assert/strict'
import { runExpiredPdfCleanup, assertCleanupJob } from '../src/services/authorStorePdfCleanupWorker.service.js'
const bucket = 'shadow-private'
const key = 'author-private-pdfs/11111111-1111-4111-8111-111111111111/book.pdf'
const job = { product_id:'22222222-2222-4222-8222-222222222222',asset_id:'33333333-3333-4333-8333-333333333333',storage_key:key,public_url:`r2-private://${bucket}/${key}`,attempt:1 }
function fixture({ jobs = [job], verify = true, complete = true, failDelete = false, claim = {} } = {}) {
  const calls = [], warnings = []
  const db = { async rpc(name,args) {
    calls.push(name)
    if (name === 'claim_daily_pdf_cleanup_v1') return {data:{ok:true,jobs,...claim}}
    if (name === 'verify_claimed_pdf_cleanup_v1') { assert.equal(args.p_product_id,job.product_id); return {data:{ok:verify}} }
    if (name === 'complete_pdf_cleanup_v1') return {data:{ok:complete,completed:complete}}
    throw new Error('unexpected RPC')
  } }
  const run = () => runExpiredPdfCleanup({db,bucket,deleteObject:async j => {calls.push('delete');assert.equal(j.storage_key,key);if(failDelete)throw new Error(key)},logger:{warn:(...args)=>warnings.push(args)}})
  return {run,calls,warnings}
}
test('successful sequence verifies before delete, then completes',async()=>{const f=fixture();assert.deepEqual(await f.run(),{claimed:1,completed:1,failed:0,skipped:false});assert.deepEqual(f.calls,['claim_daily_pdf_cleanup_v1','verify_claimed_pdf_cleanup_v1','delete','complete_pdf_cleanup_v1'])})
test('already ran or no jobs does not delete',async()=>{const f=fixture({jobs:[],claim:{already_ran:true}});assert.equal((await f.run()).skipped,true);assert.equal(f.calls.length,1)})
test('reference verification failure stops deletion',async()=>{const f=fixture({verify:false});assert.equal((await f.run()).failed,1);assert.ok(!f.calls.includes('delete'))})
test('wrong bucket stops deletion',async()=>{const f=fixture({jobs:[{...job,public_url:`r2-private://wrong/${key}`} ]});assert.equal((await f.run()).failed,1);assert.equal(f.calls.length,1)})
test('R2 failure never completes and logs no key',async()=>{const f=fixture({failDelete:true});assert.equal((await f.run()).failed,1);assert.ok(!f.calls.includes('complete_pdf_cleanup_v1'));assert.ok(!JSON.stringify(f.warnings).includes(key))})
test('completion failure remains a failed job for retry',async()=>{const f=fixture({complete:false});assert.equal((await f.run()).failed,1);assert.equal(f.calls.at(-1),'complete_pdf_cleanup_v1')})
test('malformed over-limit response rejected before deletion',async()=>{const f=fixture({jobs:Array(21).fill(job)});await assert.rejects(f.run(),/CLAIM_INVALID/);assert.equal(f.calls.length,1)})
test('duplicate key deleted at most once per response',async()=>{const f=fixture({jobs:[job,job]});assert.equal((await f.run()).failed,1);assert.equal(f.calls.filter(x=>x==='delete').length,1)})
test('invalid IDs, traversal, and attempt rejected',()=>{for(const invalid of [{...job,product_id:'bad'},{...job,storage_key:key+'/../x'},{...job,attempt:0}])assert.throws(()=>assertCleanupJob(invalid,bucket))})
