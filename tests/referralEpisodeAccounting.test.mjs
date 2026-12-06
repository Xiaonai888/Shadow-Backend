import test from 'node:test'
import assert from 'node:assert/strict'
import {
  referralEpisodeAccountingReady, diamondUnlockPurchaseRpcName,
  prepareReferralEarningRow, insertReferralAuthorEarnings,
  readReferralCommissionDiamonds, sumReferralCommissionDiamonds,
  normalizeReferralDiamonds, referralRevenueBalances,
} from '../src/services/referralEpisodeAccounting.service.js'

const earning = (id = 'unlock-1') => ({
  unlock_transaction_id: id, author_earned_diamonds: 63,
  paid_diamonds: 90, original_diamonds: 100,
  platform_earned_diamonds: 18, diamond_to_usd_rate: 0.01,
  withholding_enabled: true, withholding_percent: 10,
  metadata: {},
})
const commissioned = () => ({...earning(), author_earned_diamonds: 54,
  metadata: {shadow_referral_v1: {source_unlock_key: 'unlock-1', commission_bps: 1000,
    commission_diamonds: 9, original_author_diamonds: 63}}})

test('default disabled, exact true only', () => {
  for (const value of [undefined, 'false', 'TRUE', '1', true]) assert.equal(referralEpisodeAccountingReady({SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY:value}), false)
  assert.equal(referralEpisodeAccountingReady({SHADOW_REFERRAL_EPISODE_ACCOUNTING_READY:'true'}), true)
})
test('RPC route preserves legacy by default', () => {
  assert.equal(diamondUnlockPurchaseRpcName(false), 'commit_diamond_episode_unlock_purchase')
  assert.equal(diamondUnlockPurchaseRpcName(true), 'shadow_referral_commit_funded_unlock_v1')
})
test('legacy row has no referral commission', () => assert.equal(readReferralCommissionDiamonds(earning()), 0))
test('SQL snapshot commission, original author allocation and platform unchanged', () => {
  const row = commissioned()
  assert.equal(readReferralCommissionDiamonds(row), 9)
  assert.equal(row.author_earned_diamonds, 54)
  assert.equal(row.platform_earned_diamonds, 18)
  assert.equal(referralRevenueBalances(81, 54, 18, 9), true)
  assert.equal(referralRevenueBalances(81, 54, 18, 0), false)
})
test('legacy balance still matches', () => assert.equal(referralRevenueBalances(81, 63, 18), true))
test('sum commission across canonical earnings, including legacy rows', () => assert.equal(sumReferralCommissionDiamonds([earning('old'), commissioned()]), 9))
test('reject incorrect snapshot identity, rate, amount and allocation', () => {
  for (const override of [{source_unlock_key:'wrong'}, {commission_bps:500}, {commission_diamonds:8}, {original_author_diamonds:62}, {commission_diamonds:null}]) {
    const row = commissioned(); Object.assign(row.metadata.shadow_referral_v1, override)
    assert.throws(() => readReferralCommissionDiamonds(row))
  }
})
test('reject snapshot for discount at or above 50%', () => {
  const row = commissioned(); row.original_diamonds = 180
  assert.throws(() => readReferralCommissionDiamonds(row))
})
test('reject negative, empty, invalid and non-finite amounts', () => {
  for (const value of [-1, '', ' ', null, true, NaN, Infinity]) assert.throws(() => normalizeReferralDiamonds(value))
})
test('prepare payout precision without changing tier or allocation', () => {
  const row = earning(); const output = prepareReferralEarningRow(row)
  assert.equal(output.author_gross_usd, '0.630000')
  assert.equal(output.withholding_amount_usd, '0.063000')
  assert.equal(output.author_net_payout_usd, '0.567000')
  assert.equal(output.author_earned_diamonds, row.author_earned_diamonds)
  assert.equal(output.platform_earned_diamonds, row.platform_earned_diamonds)
  assert.notEqual(output, row)
})
test('numeric half-up rounding and disabled withholding', () => {
  const row = {...earning(), author_earned_diamonds:'1.00005', diamond_to_usd_rate:'0.01', withholding_enabled:false}
  const output = prepareReferralEarningRow(row)
  assert.equal(output.author_gross_usd, '0.010001')
  assert.equal(output.withholding_amount_usd, '0.000000')
  assert.equal(output.author_net_payout_usd, '0.010001')
})
test('RPC uses exact name and p_rows contract', async () => {
  const calls = []
  const db = {rpc: async (name, args) => {calls.push({name,args}); return {data:[commissioned()],error:null}}}
  assert.deepEqual(await insertReferralAuthorEarnings(db,[earning()]), [commissioned()])
  assert.equal(calls[0].name, 'shadow_referral_insert_author_earnings_v1')
  assert.equal(calls[0].args.p_rows[0].author_gross_usd, '0.630000')
})
test('RPC errors never fall back to a second write', async () => {
  let calls = 0; const error = new Error('connection lost')
  const db = {rpc:async () => {calls++; return {error}}, from: () => assert.fail('legacy fallback')}
  await assert.rejects(insertReferralAuthorEarnings(db,[earning()]), error)
  assert.equal(calls,1)
})
test('reject wrong or missing returned transaction IDs', async () => {
  for (const data of [null, [], [earning('other')], [earning(),earning()]]) {
    await assert.rejects(insertReferralAuthorEarnings({rpc:async()=>({data})},[earning()]), /RESULT_INVALID/)
  }
})
test('reject duplicate IDs before any RPC', async () => {
  await assert.rejects(insertReferralAuthorEarnings({rpc:()=>assert.fail('RPC called')},[earning(),earning()]), /INVALID_EARNING_BATCH/)
})
test('large batches respect SQL limit of 500 rows', async () => {
  const lengths = []
  const db = {rpc:async (_, {p_rows})=>{lengths.push(p_rows.length); return {data:p_rows}}}
  const rows = Array.from({length:501},(_,i)=>earning(`unlock-${i}`))
  assert.equal((await insertReferralAuthorEarnings(db,rows)).length,501)
  assert.deepEqual(lengths,[500,1])
})
test('empty batch no RPC', async () => assert.deepEqual(await insertReferralAuthorEarnings({rpc:()=>assert.fail('RPC called')},[]),[]))
