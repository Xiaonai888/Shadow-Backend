import test from 'node:test'
import assert from 'node:assert/strict'
import { createSearchAiFallback } from '../src/services/searchAiFallback.service.js'
import { createSearchAiBudget } from '../src/services/searchAiBudget.service.js'
const args={keyword:'unmatched query',items:[],scope:['stories','Khmer',false],actorId:'reader-a',submitted:true,searchStatus:'complete'}
const fail=()=>assert.fail('unexpected AI request')
test('disabled, typing, incomplete, good matches and guest never call AI',async()=>{
  const off=createSearchAiFallback({suggestCorrection:fail,verifyCorrection:fail});assert.equal((await off(args)).reason,'disabled')
  const run=createSearchAiFallback({enabled:true,suggestCorrection:fail,verifyCorrection:fail})
  for(const a of [{submitted:false},{searchStatus:'partial'},{actorId:''},{items:[{id:'1',title:args.keyword}]},{keyword:'a'}]) assert.equal((await run({...args,...a})).source,'none')
})
test('verified correction is shared across readers but verified again',async()=>{
  let ai=0,verify=0;const run=createSearchAiFallback({enabled:true,suggestCorrection:async()=>{ai++;return 'Correct title'},verifyCorrection:async()=>{verify++;return true}})
  assert.equal((await run(args)).source,'ai');assert.equal((await run({...args,actorId:'reader-b'})).source,'cache');assert.equal(ai,1);assert.equal(verify,2)
})
test('stale cache never triggers AI on same turn',async()=>{
  let ai=0,valid=true;const run=createSearchAiFallback({enabled:true,suggestCorrection:async()=>{ai++;return 'Correct title'},verifyCorrection:async()=>valid})
  await run(args);valid=false;assert.equal((await run(args)).reason,'stale_correction');assert.equal(ai,1)
})
test('unverified and invalid corrections do not repeat AI requests',async()=>{
  for(const value of ['Wrong guess',null,args.keyword]){let ai=0;const run=createSearchAiFallback({enabled:true,suggestCorrection:async()=>{ai++;return value},verifyCorrection:async()=>false})
    assert.equal((await run(args)).source,'none');assert.equal((await run({...args,actorId:'other'})).reason,'negative_cache_hit');assert.equal(ai,1)}
})
test('same-key duplicates and global concurrency cannot call AI',async()=>{
  let release;const run=createSearchAiFallback({enabled:true,maxPending:1,suggestCorrection:()=>new Promise(r=>{release=r}),verifyCorrection:async()=>true})
  const p=run(args);assert.equal((await run({...args,actorId:'other'})).reason,'request_in_progress');assert.equal((await run({...args,keyword:'different query'})).reason,'concurrency_limit');release('Correct title');assert.equal((await p).source,'ai')
})
test('provider failure consumes budget, releases lock, and never retries automatically',async()=>{
  let ai=0;const run=createSearchAiFallback({enabled:true,reserve:createSearchAiBudget({dailyLimit:1}),suggestCorrection:async()=>{ai++;throw Error('private provider message')},verifyCorrection:fail})
  assert.equal((await run(args)).reason,'fallback_error');assert.equal((await run(args)).reason,'daily_budget_exhausted');assert.equal(ai,1)
})
test('scope isolation does not leak cached corrections',async()=>{
  let ai=0;const run=createSearchAiFallback({enabled:true,suggestCorrection:async()=>{ai++;return 'Correct title'},verifyCorrection:async()=>true})
  await run(args);assert.equal((await run({...args,actorId:'other',scope:['stories','Khmer',true]})).source,'ai');assert.equal(ai,2)
})
