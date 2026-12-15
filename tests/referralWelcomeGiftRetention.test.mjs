import test from 'node:test'
import assert from 'node:assert/strict'
import {applyReferralWelcomeGiftRetention,excludeUnclaimedReferralWelcomeGift} from '../src/services/referralWelcomeGiftRetention.service.js'
const cutoffs={generalCutoff:'2025-12-15T00:00:00.000Z',reminderCutoff:'2026-12-08T00:00:00.000Z'}
function query(){return {filters:[],or(value){this.filters.push(value);return this}}}
test('list predicate preserves ordinary retention and unclaimed gift',()=>{
 const q=query(); assert.equal(applyReferralWelcomeGiftRetention(q,cutoffs),q)
 assert.deepEqual(q.filters,[`and(reference_id.eq.referral_welcome_gift_v1,claimed_at.is.null),and(created_at.gte.${cutoffs.generalCutoff},or(reference_id.is.null,reference_id.not.ilike.daily_checkin_reminder_%,created_at.gte.${cutoffs.reminderCutoff}))`])
})
test('cleanup excludes only unclaimed exact gift and includes null references',()=>{
 const q=query();assert.equal(excludeUnclaimedReferralWelcomeGift(q),q)
 assert.deepEqual(q.filters,['reference_id.is.null,reference_id.neq.referral_welcome_gift_v1,claimed_at.not.is.null'])
})
test('invalid cutoff cannot enter query grammar',()=>{
 const q=query(); assert.throws(()=>applyReferralWelcomeGiftRetention(q,{...cutoffs,generalCutoff:'bad,claimed_at.is.null'}),TypeError);assert.equal(q.filters.length,0)
})
