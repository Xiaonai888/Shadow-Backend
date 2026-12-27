import test from 'node:test'
import assert from 'node:assert/strict'
import {createGrowthStorageCleanup} from './growthStorageCleanup.js'
import {createGrowthDailyJob} from './growthDailyJob.service.js'
const day='2026-12-27',clock=()=>Date.parse(day+'T01:00:00Z')
const valid={day,status:'completed',ai_deleted:1,jobs_deleted:2}
test('bounded cleanup once per day',async()=>{let calls=0;const s=createGrowthStorageCleanup({clock,db:{rpc:async name=>{assert.equal(name,'cleanup_shadow_growth_storage_v1');calls++;return {data:valid}}}});assert.deepEqual(await s.runDaily(),valid);assert.equal((await s.runDaily()).status,'already_attempted');assert.equal(calls,1)})
test('invalid counts rejected',async()=>{const s=createGrowthStorageCleanup({clock,db:{rpc:async()=>({data:{...valid,ai_deleted:101}})}});await assert.rejects(s.runDaily(),{code:'GROWTH_INVALID_STORAGE_CLEANUP'})})
test('failure not retried',async()=>{const s=createGrowthStorageCleanup({clock,db:{rpc:async()=>({error:{code:'42501'}})}});await assert.rejects(s.runDaily(),{code:'GROWTH_DB_FAILED'});assert.equal((await s.runDaily()).status,'already_attempted')})
function job(enabled,claim,fail=false){let calls=0;const j=createGrowthDailyJob({db:{},clock,env:{},logger:{},retentionEnabled:false,cleanupEnabled:enabled,services:{checkpoint:{claim:async()=>claim,finish:async()=>{}},snapshots:{capture:async date=>({status:'existing',snapshot:{date}})},reports:{report:async(period,end)=>({period,end,status:'observed',diagnosis:{issues:[]}})},memory:{observe:async()=>0},cleanup:{runDaily:async()=>({status:'completed'})},storageCleanup:{runDaily:async()=>{calls++;if(fail)throw Error('secret');return valid}}}});return {j,calls:()=>calls}}
test('disabled and unclaimed jobs do not clean',async()=>{for(const [enabled,claim] of [[false,'token'],[true,null]]){const h=job(enabled,claim);await h.j.runDue();assert.equal(h.calls(),0)}})
test('claimed job cleans; failure does not invalidate report',async()=>{for(const fail of [false,true]){const h=job(true,'token',fail);const r=await h.j.runDue();assert.equal(r.status,'observed');assert.equal(r.storage_cleanup,fail?'failed':'completed');assert.equal(h.calls(),1)}})
