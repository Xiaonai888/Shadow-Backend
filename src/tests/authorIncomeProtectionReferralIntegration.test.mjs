// Integration of the existing JS referral reconciliation contract with the
// new RPC response. Mocked database response; not an end-to-end SQL test.
import test from 'node:test'
import assert from 'node:assert/strict'
import { insertProtectedAuthorEarnings } from '../services/authorIncomeProtectionWriter.service.js'
import { readReferralCommissionDiamonds, referralRevenueBalances } from '../services/referralEpisodeAccounting.service.js'
const cutoff='2026-01-01T00:00:00.000Z'
const env={SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY:'true'}
const original={unlock_transaction_id:'a',paid_diamonds:100,original_diamonds:100,net_paid_diamonds:100,author_earned_diamonds:20,platform_earned_diamonds:80,diamond_to_usd_rate:0.01,withholding_enabled:false,withholding_percent:0,author_share_percent:20,metadata:{}}
function protectedRow(overrides={}) {
  return {...original,author_share_percent:50,author_earned_diamonds:50,platform_earned_diamonds:40,author_gross_usd:0.5,author_net_payout_usd:0.5,metadata:{shadow_referral_v1:{source_unlock_key:'a',commission_diamonds:10,original_author_diamonds:60,commission_bps:1000}},...overrides}
}
test('protected 50/40/10 row reconciles through existing referral validator',async()=>{
  const canonical=protectedRow()
  const [saved]=await insertProtectedAuthorEarnings({rpc:async()=>({data:[canonical]})},[original],cutoff,{env})
  const commission=readReferralCommissionDiamonds(saved)
  assert.equal(commission,10)
  assert.equal(saved.author_earned_diamonds,50)
  assert.equal(referralRevenueBalances(saved.net_paid_diamonds,saved.author_earned_diamonds,saved.platform_earned_diamonds,commission),true)
})
test('existing replay stays canonical; historical earnings are not repriced',async()=>{
  const historical={...original,author_earned_diamonds:10,metadata:{shadow_referral_v1:{source_unlock_key:'a',commission_diamonds:10,original_author_diamonds:20,commission_bps:1000}}}
  const [saved]=await insertProtectedAuthorEarnings({rpc:async()=>({data:[historical]})},[original],cutoff,{env})
  assert.deepEqual(saved,historical)
  assert.equal(referralRevenueBalances(100,saved.author_earned_diamonds,saved.platform_earned_diamonds,readReferralCommissionDiamonds(saved)),true)
})
test('existing reconciliation detects a wrongly credited platform',()=>{
  const saved=protectedRow({platform_earned_diamonds:50})
  assert.equal(referralRevenueBalances(100,50,50,readReferralCommissionDiamonds(saved)),false)
})
test('existing reconciliation rejects a malformed funding snapshot',()=>{
  const saved=protectedRow({author_earned_diamonds:40})
  assert.throws(()=>readReferralCommissionDiamonds(saved),/REFERRAL_INVALID_EARNING_SNAPSHOT/)
})
