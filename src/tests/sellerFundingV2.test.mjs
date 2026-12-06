import test from 'node:test'
import assert from 'node:assert/strict'
import { readEpisodeAffiliateAllocation, episodeAffiliateRevenueBalances, sumEpisodeAffiliateAllocations } from '../services/sellerEpisodeAccounting.service.js'
const key = '00000000-0000-4000-8000-000000000001'
const marker = { source_unlock_key: key, policy_version: 2, funding_source: 'platform', commission_bps: 1000,
  commission_diamonds: 8, original_author_diamonds: 40, original_platform_diamonds: 40,
  stage_share_percent: 50, author_share_percent: 50 }
function row(overrides = {}, snapshot = {}) {
  return { unlock_transaction_id: key, paid_diamonds: 80, original_diamonds: 100,
    net_paid_diamonds: 80, author_share_percent: 50, author_earned_diamonds: 40,
    platform_earned_diamonds: 32, ...overrides, metadata: { shadow_seller_v1: { ...marker, ...snapshot } } }
}
const reject = r => assert.throws(() => readEpisodeAffiliateAllocation(r), /SELLER_INVALID_FUNDING_SNAPSHOT/)
test('50% stage: Shadow funds 10% of paid amount, not original', () => {
  const r = row(); assert.equal(readEpisodeAffiliateAllocation(r).sellerDiamonds, 8); assert.equal(episodeAffiliateRevenueBalances(r), true)
})
test('70% share: author funds commission and platform stays unchanged', () => {
  const r = row({ author_share_percent: 70, author_earned_diamonds: 48, platform_earned_diamonds: 24 },
    { funding_source: 'author', author_share_percent: 70, original_author_diamonds: 56, original_platform_diamonds: 24 });
  assert.equal(readEpisodeAffiliateAllocation(r).sellerDiamonds, 8); assert.equal(episodeAffiliateRevenueBalances(r), true)
})
test('100% share with qualifying stage: author pays seller', () => {
  const r = row({ author_share_percent: 100, author_earned_diamonds: 72, platform_earned_diamonds: 0 },
    { funding_source: 'author', author_share_percent: 100, original_author_diamonds: 80, original_platform_diamonds: 0 });
  assert.equal(episodeAffiliateRevenueBalances(r), true)
})
test('stage below 50 rejected even with boost', () => reject(row({author_share_percent:100}, {stage_share_percent:49, author_share_percent:100, funding_source:'author'})))
test('exact 50% discount excluded', () => reject(row({paid_diamonds:50,net_paid_diamonds:50}, {commission_diamonds:5})))
test('discount beyond 50% excluded', () => reject(row({paid_diamonds:40,net_paid_diamonds:40}, {commission_diamonds:4})))
test('wrong funding source rejected', () => reject(row({}, {funding_source:'author'})))
test('author debit rejected at 50%', () => reject(row({author_earned_diamonds:32, platform_earned_diamonds:40})))
test('cannot debit both sides', () => reject(row({author_earned_diamonds:32})))
test('original price instead of paid price rejected', () => reject(row({}, {commission_diamonds:10})))
test('invalid version cannot fall back to V1', () => reject(row({}, {policy_version:3})))
test('missing stage rejected', () => reject(row({}, {stage_share_percent:null})))
test('canonical source mismatch rejected', () => reject(row({}, {source_unlock_key:'other'})))
test('direct costs unchanged, commission still based on paid', () => {
  const r=row({net_paid_diamonds:60,author_earned_diamonds:30,platform_earned_diamonds:22},{original_author_diamonds:30,original_platform_diamonds:30});
  assert.equal(episodeAffiliateRevenueBalances(r),true)
})
test('legacy V1 snapshot remains compatible', () => {
  const r={...row(),author_earned_diamonds:32,platform_earned_diamonds:40,metadata:{shadow_seller_v1:{source_unlock_key:key,commission_bps:1000,commission_diamonds:8,original_author_diamonds:40}}};
  assert.equal(readEpisodeAffiliateAllocation(r).sellerDiamonds,8)
})
test('mixed V1 and V2 canonical purchase rows sum without double credit', () => {
  const second='00000000-0000-4000-8000-000000000002';
  const r={...row(),unlock_transaction_id:second,author_earned_diamonds:32,platform_earned_diamonds:40,metadata:{shadow_seller_v1:{source_unlock_key:second,commission_bps:1000,commission_diamonds:8,original_author_diamonds:40}}};
  assert.deepEqual(sumEpisodeAffiliateAllocations([row(),r]),{sellerDiamonds:16,referralDiamonds:0,totalDiamonds:16});
  assert.throws(()=>sumEpisodeAffiliateAllocations([row(),row()]),/SELLER_INVALID_EARNING_BATCH/)
})
