import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeDistributionSamples } from '../src/services/storyDistributionDailyAnalysis.service.js'
const now = Date.UTC(2026,11,23)
const storyId = '00000000-0000-4000-8000-000000000001'
const sample = {id:'sample-1',storyId,audience:'a',complete:true,uniqueImpressions:1000,uniqueClicks:800,uniqueQualifiedReads:600}
const baselines = {a:{audience:'a',complete:true,uniqueImpressions:1000,uniqueQualifiedReads:200}}
const run = (s=sample,states={},b=baselines)=>analyzeDistributionSamples({samples:[s],states,baselines:b,now})
test('Incomplete sample cannot write state',()=>assert.deepEqual(run({...sample,complete:false}),[]))
test('Missing baseline cannot write state',()=>assert.deepEqual(run(sample,{},{}),[]))
test('Mismatched audience cannot write state',()=>assert.deepEqual(run(sample,{}, {a:{...baselines.a,audience:'b'}}),[]))
test('Invalid funnel cannot write state',()=>assert.deepEqual(run({...sample,uniqueClicks:100}),[]))
test('Strong verified sample produces one update',()=>{const rows=run();assert.equal(rows.length,1);assert.equal(rows[0].story_id,storyId);assert.equal(rows[0].state.lastSampleId,sample.id)})
test('Previously accepted sample cannot write again',()=>{const rows=run();assert.equal(rows.length,1);assert.deepEqual(run(sample,{[storyId]:rows[0].state}),[])})
test('Duplicate story in batch produces one update',()=>assert.equal(analyzeDistributionSamples({samples:[sample,sample],baselines,now}).length,1))
