import test from 'node:test'
import assert from 'node:assert/strict'
import {
  sellerEpisodeAccountingReady,
  insertSellerAuthorEarnings,
  sumEpisodeAffiliateAllocations,
  episodeAffiliateRevenueBalances,
} from '../services/sellerEpisodeAccounting.service.js'

const enabled = { SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY: 'true', SHADOW_SELLER_EPISODE_ACCOUNTING_READY: 'true' }
const makeRow = (id, program = null) => ({
  unlock_transaction_id: id,
  paid_diamonds: 90,
  original_diamonds: 100,
  net_paid_diamonds: 90,
  author_earned_diamonds: program ? 54 : 63,
  platform_earned_diamonds: 27,
  diamond_to_usd_rate: 0.01,
  withholding_enabled: false,
  withholding_percent: 0,
  metadata: program ? { [`shadow_${program}_v1`]: {
    source_unlock_key: id, commission_bps: 1000,
    commission_diamonds: 9, original_author_diamonds: 63,
  }} : {},
})

test('accounting disabled by default', () => assert.equal(sellerEpisodeAccountingReady({}), false))
test('seller gate alone is insufficient', () => assert.equal(sellerEpisodeAccountingReady({ SHADOW_SELLER_EPISODE_ACCOUNTING_READY: 'true' }), false))
test('referral gate alone does not select seller writer', () => assert.equal(sellerEpisodeAccountingReady({ SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY: 'true' }), false))
test('both exact flags required', () => {
  assert.equal(sellerEpisodeAccountingReady(enabled), true)
  assert.equal(sellerEpisodeAccountingReady({ ...enabled, SHADOW_SELLER_EPISODE_ACCOUNTING_READY: 'TRUE' }), false)
})
test('empty and legacy rows have no affiliate allocations', () => {
  const zero = { referralDiamonds: 0, sellerDiamonds: 0, totalDiamonds: 0 }
  assert.deepEqual(sumEpisodeAffiliateAllocations([]), zero)
  assert.deepEqual(sumEpisodeAffiliateAllocations([makeRow('a')]), zero)
})
test('seller and referral earnings remain separate across episodes', () => {
  assert.deepEqual(sumEpisodeAffiliateAllocations([makeRow('a', 'seller'), makeRow('b', 'referral'), makeRow('c')]), { referralDiamonds: 9, sellerDiamonds: 9, totalDiamonds: 18 })
})
test('all canonical rows balance without relabeling affiliate income', () => {
  for (const program of [null, 'referral', 'seller']) assert.equal(episodeAffiliateRevenueBalances(makeRow('a', program)), true)
})
test('dual program marker on one earning is rejected', () => {
  const row = makeRow('a', 'seller')
  row.metadata.shadow_referral_v1 = row.metadata.shadow_seller_v1
  assert.throws(() => sumEpisodeAffiliateAllocations([row]), /SELLER_REFERRAL_DOUBLE_ALLOCATION/)
})
test('duplicate and missing canonical keys rejected', () => {
  assert.throws(() => sumEpisodeAffiliateAllocations([makeRow('a'), makeRow('a')]), /SELLER_INVALID_EARNING_BATCH/)
  assert.throws(() => sumEpisodeAffiliateAllocations([makeRow('')]), /SELLER_INVALID_EARNING_BATCH/)
})
test('invalid stored commission rejected', () => {
  const row = makeRow('a', 'seller')
  row.metadata.shadow_seller_v1.commission_diamonds = 10
  assert.throws(() => sumEpisodeAffiliateAllocations([row]), /REFERRAL_INVALID_EARNING_SNAPSHOT/)
})
test('50 percent promotion cannot create a seller commission marker', () => {
  const row = makeRow('a', 'seller')
  row.original_diamonds = 180
  assert.throws(() => sumEpisodeAffiliateAllocations([row]), /REFERRAL_INVALID_EARNING_SNAPSHOT/)
})
test('disabled writer does not call database', async () => {
  let calls = 0
  await assert.rejects(insertSellerAuthorEarnings({ rpc: () => { calls++ } }, [makeRow('a')], { env: {} }), /SELLER_EPISODE_ACCOUNTING_NOT_READY/)
  assert.equal(calls, 0)
})
test('selected writer uses exactly the seller RPC and canonical response', async () => {
  const calls = []
  const result = await insertSellerAuthorEarnings({ rpc: async (name, args) => {
    calls.push({ name, args })
    return { data: [makeRow('a', 'seller')] }
  }}, [makeRow('a')], { env: enabled })
  assert.equal(calls.length, 1)
  assert.equal(calls[0].name, 'shadow_seller_insert_author_earnings_v1')
  assert.equal(calls[0].args.p_rows[0].author_gross_usd, '0.630000')
  assert.equal(sumEpisodeAffiliateAllocations(result).sellerDiamonds, 9)
})
test('failed RPC is never retried via legacy writer', async () => {
  const calls = []
  const error = new Error('unknown commit outcome')
  await assert.rejects(insertSellerAuthorEarnings({ rpc: async name => { calls.push(name); return { error } } }, [makeRow('a')], { env: enabled }), error)
  assert.deepEqual(calls, ['shadow_seller_insert_author_earnings_v1'])
})
test('input cannot provide seller or referral markers', async () => {
  let calls = 0
  for (const program of ['seller', 'referral']) {
    await assert.rejects(insertSellerAuthorEarnings({ rpc: () => { calls++ } }, [makeRow('a', program)], { env: enabled }), /SELLER_INVALID_EARNING_INPUT/)
  }
  assert.equal(calls, 0)
})
