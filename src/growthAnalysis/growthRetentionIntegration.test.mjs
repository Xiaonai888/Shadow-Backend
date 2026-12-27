import test from 'node:test'
import assert from 'node:assert/strict'
import {createReaderRetentionService} from './readerRetention.service.js'
import {createGrowthDailyJob} from './growthDailyJob.service.js'
const clock=()=>Date.parse('2026-12-27T01:00:00Z'), target='2026-12-26'
test('stored retention GET never invokes measuring RPC; caches missing observations',async()=>{
 let reads=0
 const db={rpc(){assert.fail('write RPC')},from(table){assert.equal(table,'shadow_growth_reader_retention');reads++;return {select(){return this},eq(k,v){assert.equal(v,target);return this},limit(n){assert.equal(n,4);return Promise.resolve({data:[],error:null})}}}}
 const service=createReaderRetentionService({db,clock});const result=await service.read(target)
 assert.equal(result.results.length,3);assert.ok(result.results.every(r=>r.reason==='NOT_MEASURED'&&r.rate_percent===null));await service.read(target);assert.equal(reads,1)
})
test('daily job measures retention once after snapshot',async()=>{
 const calls=[];const job=createGrowthDailyJob({clock,logger:{},retentionEnabled:true,services:{snapshots:{async capture(date){calls.push('snapshot');return {status:'persisted',snapshot:{date}}}},reports:{async report(period,end){return {end,status:'partial',diagnosis:{issues:[]}}}},memory:{observe(){assert.fail()}},retention:{async measure(date){calls.push('retention');return {target_date:date,results:[1,7,30].map(()=>({status:'unavailable'}))}}}}})
 assert.equal((await job.runDue()).retention,'partial');await job.runDue();assert.deepEqual(calls,['snapshot','retention'])
})
