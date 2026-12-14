import test from 'node:test'
import assert from 'node:assert/strict'
import { createSearchAiBudget } from '../src/services/searchAiBudget.service.js'
import { createSearchCorrectionCache, searchCorrectionKey, normalizeSearchCorrection } from '../src/services/searchCorrectionCache.service.js'
const scope=['stories','Khmer',false]
const key=searchCorrectionKey('wrong title',scope)
test('daily budget and per-user cooldown are reserved synchronously',()=>{
  let now=0;const reserve=createSearchAiBudget({now:()=>now,dailyLimit:3,actorDailyLimit:2,cooldownMs:10})
  assert.equal(reserve('a').allowed,true);assert.equal(reserve('a').reason,'actor_cooldown');now=10
  assert.equal(reserve('a').allowed,true);assert.equal(reserve('a').reason,'actor_daily_limit')
  assert.equal(reserve('b').remaining,0);assert.equal(reserve('c').reason,'daily_budget_exhausted')
  now=86_400_000;assert.equal(reserve('a').remaining,2)
})
test('invalid actor, capacity and backwards clock fail closed',()=>{
  let now=100;const reserve=createSearchAiBudget({now:()=>now,maxActors:1})
  assert.equal(reserve('').allowed,false);assert.equal(reserve('a').allowed,true);assert.equal(reserve('b').reason,'actor_capacity')
  now=99;assert.equal(reserve('a').reason,'invalid_clock')
})
test('cache scope isolates language and age and invalid scope rejected',()=>{
  assert.notEqual(key,searchCorrectionKey('wrong title',['stories','Khmer',true]));assert.notEqual(key,searchCorrectionKey('wrong title',['stories','English',false]));assert.equal(searchCorrectionKey('wrong title',[{}]),null)
})
test('positive and negative TTL, no sliding expiry',()=>{
  let now=0;const c=createSearchCorrectionCache({now:()=>now,positiveTtlMs:10,negativeTtlMs:3})
  assert.equal(c.setVerified(key,'Correct title'),true);now=9;assert.deepEqual(c.get(key),{hit:true,correction:'Correct title'});now=10;assert.equal(c.get(key).hit,false)
  c.setNoCorrection(key);now=12;assert.deepEqual(c.get(key),{hit:true,correction:null});now=13;assert.equal(c.get(key).hit,false)
})
test('cache capacity and invalid provider output',()=>{
  const c=createSearchCorrectionCache({maxKeys:1});const key2=searchCorrectionKey('other title',scope)
  assert.equal(c.setVerified(key,'\ninvalid'),false);assert.equal(normalizeSearchCorrection('a'.repeat(121)),'');assert.equal(c.setVerified(key,'Valid title'),true);c.setNoCorrection(key2);assert.equal(c.get(key).hit,false)
})
