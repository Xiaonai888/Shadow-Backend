import test from 'node:test'
import assert from 'node:assert/strict'
import { evaluateSearchAiFallback as gate } from '../src/services/searchAiFallbackPolicy.service.js'
import { evaluateSearchConfidence } from '../src/services/searchConfidence.service.js'
const base={enabled:true,submitted:true,searchStatus:'complete',confidence:evaluateSearchConfidence('unmatched query',[]),correctionCache:'miss',rateLimitAllowed:true,budgetReserved:true,requestLockAcquired:true}
test('default and missing config deny AI',()=>assert.deepEqual(gate(),{allowed:false,reason:'disabled'}))
test('typing never triggers AI',()=>assert.equal(gate({...base,submitted:false}).reason,'not_submitted'))
test('network errors, partial search and unknown completion deny AI',()=>{
  for(const status of ['error','partial','unknown',undefined])assert.equal(gate({...base,searchStatus:status}).allowed,false)
})
test('usable and ambiguous results never trigger AI',()=>{
  for(const rows of [[{id:'1',title:'unmatched query'}],[{id:'1',title:'unmatched query'},{id:'2',title:'unmatched query'}]])assert.equal(gate({...base,confidence:evaluateSearchConfidence('unmatched query',rows)}).allowed,false)
})
test('correction cache must be checked and must miss',()=>{
  assert.equal(gate({...base,correctionCache:'hit'}).reason,'correction_cache_hit');assert.equal(gate({...base,correctionCache:'unchecked'}).allowed,false)
})
test('limit, lock and reserved budget are independently required',()=>{
  for(const key of ['rateLimitAllowed','budgetReserved','requestLockAcquired'])assert.equal(gate({...base,[key]:false}).allowed,false)
})
test('missing or contradictory confidence score fails closed',()=>{
  for(const confidence of [null,{level:'low',eligibleForAi:true,reason:'no_results'},{...base.confidence,topScore:700},{...base.confidence,metadataScore:500}])assert.equal(gate({...base,confidence}).allowed,false)
})
test('only explicit fully eligible submission passes the pure policy',()=>assert.deepEqual(gate(base),{allowed:true,reason:'eligible'}))
