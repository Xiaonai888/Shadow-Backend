import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveReferralBrowserCapabilities } from '../services/referralBrowserCapabilities.service.js'
const off = { readReady:false, writesReady:false, qrReady:false, withdrawalReady:false }
const all = { readReady:true, writesReady:true, qrReady:true, withdrawalReady:true }
const env = {
  SHADOW_REFERRAL_READ_API_READY:'true',
  SHADOW_REFERRAL_WRITE_API_READY:'true',
  SHADOW_REFERRAL_QR_REVIEW_READY:'true',
  SHADOW_REFERRAL_WITHDRAWAL_READY:'true',
}
test('missing configuration fails closed', () => assert.deepEqual(resolveReferralBrowserCapabilities({}),off))
test('read switch disables all referral capabilities', () => assert.deepEqual(resolveReferralBrowserCapabilities({...env,SHADOW_REFERRAL_READ_API_READY:'false'}),off))
test('withdraw requires the write and QR switches', () => {
  assert.deepEqual(resolveReferralBrowserCapabilities({...env,SHADOW_REFERRAL_WRITE_API_READY:'false'}),{...all,writesReady:false,withdrawalReady:false})
  assert.deepEqual(resolveReferralBrowserCapabilities({...env,SHADOW_REFERRAL_QR_REVIEW_READY:'false'}),{...all,qrReady:false,withdrawalReady:false})
  assert.deepEqual(resolveReferralBrowserCapabilities({...env,SHADOW_REFERRAL_WITHDRAWAL_READY:'false'}),{...all,withdrawalReady:false})
})
test('referral independent of seller release', () => assert.deepEqual(resolveReferralBrowserCapabilities({...env,SHADOW_SELLER_ENABLED:'false',SHADOW_SELLER_ACCOUNTING_ENABLED:'false'}),all))
test('strict booleans and no secret exposure', () => {
  assert.deepEqual(resolveReferralBrowserCapabilities({...env,SHADOW_REFERRAL_READ_API_READY:true}),off)
  const value=resolveReferralBrowserCapabilities({...env,SUPABASE_SERVICE_ROLE_KEY:'PRIVATE',SHADOW_REFERRAL_OWNER_REVIEW_READY:'true'})
  assert.deepEqual(value,all)
  assert.equal(Object.isFrozen(value),true)
})
