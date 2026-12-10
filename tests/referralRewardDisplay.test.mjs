import test from 'node:test'
import assert from 'node:assert/strict'
import { normalizeReferralRewardDisplay, loadReferralRewardDisplay, attachReferralRewardDisplay } from '../src/services/referralRewardDisplay.service.js'
const row = {enabled:true,min_account_days:7,min_paid_unlocks:3,reader_coins:1000,reader_vouchers:10,milestone_coins:10000,milestone_vouchers:100}
function mock(result, calls = []) {
  return {from(table){calls.push(['from',table]);return {select(fields){calls.push(['select',fields]);return {eq(key,value){calls.push(['eq',key,value]);return {async maybeSingle(){calls.push(['maybeSingle']);return result}}}}}}}}
}
test('returns the exact policy fields and no private data',()=>{
  assert.deepEqual(normalizeReferralRewardDisplay({...row,secret:'ignore',id:1}),row)
})
test('preserves disabled state and numeric strings',()=>{
  assert.deepEqual(normalizeReferralRewardDisplay({...row,enabled:false,reader_coins:'1000'}),{...row,enabled:false})
})
test('missing or invalid policy never invents reward values',()=>{
  for(const bad of [null,[],{}, {...row,enabled:'true'},{...row,min_paid_unlocks:0},{...row,min_account_days:366},{...row,reader_coins:-1},{...row,reader_coins:1.5},{...row,reader_coins:'1e3'},{...row,reader_coins:null},{...row,reader_coins:0,reader_vouchers:0},{...row,milestone_vouchers:1000001}]) assert.equal(normalizeReferralRewardDisplay(bad),null)
})
test('uses exactly one read-only query with explicit columns',async()=>{
  const calls=[];assert.deepEqual(await loadReferralRewardDisplay(mock({data:row,error:null},calls)),row)
  assert.deepEqual(calls,[['from','shadow_referral_reward_policy_v1'],['select','enabled,min_account_days,min_paid_unlocks,reader_coins,reader_vouchers,milestone_coins,milestone_vouchers'],['eq','id',1],['maybeSingle']])
})
test('query failure returns null without revealing internal error',async()=>{
  for(const db of [{},mock({data:null,error:{message:'private'}}),mock({data:null,error:null}),{from(){throw Error('private')}}]) assert.equal(await loadReferralRewardDisplay(db),null)
})
test('overview preserves wallet strings and code, including when policy read fails',async()=>{
  const overview={available_diamonds:'12.345678',referral_code:'A'.repeat(32),ever_bound:false,reward_slots:2}
  assert.deepEqual(await attachReferralRewardDisplay(mock({data:row,error:null}),overview),{...overview,reward_policy:row})
  assert.deepEqual(await attachReferralRewardDisplay(mock({data:null,error:{}}),overview),{...overview,reward_policy:null})
  assert.equal(Object.hasOwn(overview,'reward_policy'),false)
})
