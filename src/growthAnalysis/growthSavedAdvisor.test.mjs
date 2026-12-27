import test from 'node:test'
import assert from 'node:assert/strict'
import {mergeSavedAdvisor} from './growthSavedAdvisor.js'
import {createSavedAdvisorReader} from './growthSavedAdvisorRead.js'
import {createGrowthApiRuntime} from './growthApiRuntime.js'
const report={period:'daily',end:'2026-12-26',status:'observed',diagnosis:{issues:[{id:'decline_active_readers',metric:'active_readers',current:50,previous:100}]}}
const row={target_day:report.end,status:'completed',source:'ai',advice:[{issue_id:'decline_active_readers',priority:'high',recommendation:'Inspect reading errors',confidence:'observed_signal',requires_approval:true}]}
const clock=()=>Date.parse('2026-12-27T02:00:00Z')
test('saved advice retains trusted evidence and approval',()=>{const r=mergeSavedAdvisor(report,row);assert.equal(r.advisor_source,'ai');assert.equal(r.advice[0].evidence.current,50);assert.equal(r.advice[0].requires_approval,true);assert.equal(r.advice[0].cause,null)})
test('mismatched or malformed rows fall back',()=>{for(const x of [null,{...row,target_day:'2026-12-25'},{...row,advice:[{...row.advice[0],priority:'low'}]},{...row,advice:[{...row.advice[0],requires_approval:false}]},{...row,status:'running'}])assert.equal(mergeSavedAdvisor(report,x).advisor_source,'rules')})
test('partial and weekly never use AI',()=>{for(const x of [{...report,status:'partial'},{...report,period:'weekly'}])assert.equal(mergeSavedAdvisor(x,row).advisor_source,'rules')})
test('reader deduplicates and caches for 15 minutes',async()=>{let calls=0,now=clock();const read=createSavedAdvisorReader({clock:()=>now,storage:{read:async()=>{calls++;return row}}});await Promise.all([read(report.end),read(report.end)]);await read(report.end);assert.equal(calls,1);now+=900001;await read(report.end);assert.equal(calls,2)})
test('runtime preserves report and advice contract and handles storage failure',async()=>{const services={snapshots:{},reports:{report:async()=>report},actions:{},savedAdvisorReader:async()=>row};const runtime=createGrowthApiRuntime({services,clock,env:{}});assert.equal((await runtime.advisor('daily',report.end)).advisor_source,'ai');const failed=createGrowthApiRuntime({services:{...services,savedAdvisorReader:async()=>{throw Error('secret')}},clock,env:{}});const result=await failed.advisor('daily',report.end);assert.equal(result.advisor_status,'storage_unavailable');assert.equal(result.advice.length,1);assert.doesNotMatch(JSON.stringify(result),/secret/)})
