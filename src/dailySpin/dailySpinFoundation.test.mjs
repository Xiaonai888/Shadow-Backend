import test from 'node:test'
import assert from 'node:assert/strict'
import { DAILY_SPIN_POLICY, DAILY_SPIN_REWARDS, validateDailySpinPolicy, publicDailySpinPolicy } from './dailySpin.config.js'
import { cambodiaDayKey, cambodiaNextMidnightIso, dailySpinStatus } from './dailySpinDate.js'
import { drawDailySpinReward, expectedCoinCostPerSpin } from './dailySpinReward.service.js'
import { readDailySpinPublicCache, invalidateDailySpinPublicCache, dailySpinPublicCacheStats } from './dailySpinCache.service.js'

test('reward weights total 10000 and public percentages total 100', () => {
  assert.equal(validateDailySpinPolicy(), true)
  assert.equal(DAILY_SPIN_REWARDS.reduce((n, item) => n + item.weight, 0), 10_000)
  assert.ok(Math.abs(publicDailySpinPolicy().rewards.reduce((n, item) => n + item.probability_percent, 0) - 100) < 1e-9)
  assert.equal(expectedCoinCostPerSpin(), 114.8)
  assert.equal(DAILY_SPIN_POLICY.enabled, false)
})

test('secure-weight boundaries map to intended rewards', () => {
  assert.equal(drawDailySpinReward({ randomInteger: () => 0 }).reward_id, 'coin_50')
  assert.equal(drawDailySpinReward({ randomInteger: () => 4499 }).reward_id, 'coin_50')
  assert.equal(drawDailySpinReward({ randomInteger: () => 4500 }).reward_id, 'coin_100')
  assert.equal(drawDailySpinReward({ randomInteger: () => 9999 }).reward_id, 'voucher_2')
  assert.throws(() => drawDailySpinReward({ randomInteger: () => 10000 }), /INVALID_DAILY_SPIN_RANDOM_TICKET/)
})

test('Cambodia midnight rollover occurs at 17:00 UTC', () => {
  assert.equal(cambodiaDayKey('2026-12-29T16:59:59.999Z'), '2026-12-29')
  assert.equal(cambodiaDayKey('2026-12-29T17:00:00.000Z'), '2026-12-30')
  assert.equal(cambodiaNextMidnightIso('2026-12-29T16:00:00Z'), '2026-12-29T17:00:00.000Z')
})

test('daily cap is one free plus five eligible unlocks', () => {
  assert.equal(dailySpinStatus({ diamondUnlockCount: 0 }).available_spins, 1)
  assert.equal(dailySpinStatus({ diamondUnlockCount: 2, usedSpins: 1 }).available_spins, 2)
  assert.equal(dailySpinStatus({ diamondUnlockCount: 30, usedSpins: 6 }).available_spins, 0)
  assert.throws(() => dailySpinStatus({ diamondUnlockCount: 0, usedSpins: 2 }), /USED_SPINS_EXCEED_EARNED_SPINS/)
})

test('public cache coalesces reads, hits cache and invalidates', async () => {
  invalidateDailySpinPublicCache()
  let calls = 0
  const load = async () => { calls += 1; return { version: calls } }
  const [one, two] = await Promise.all([
    readDailySpinPublicCache('rules:v1', load),
    readDailySpinPublicCache('rules:v1', load),
  ])
  assert.deepEqual(one, two)
  assert.equal(calls, 1)
  assert.deepEqual(await readDailySpinPublicCache('rules:v1', load), one)
  invalidateDailySpinPublicCache('rules:v1')
  assert.equal((await readDailySpinPublicCache('rules:v1', load)).version, 2)
  assert.equal(dailySpinPublicCacheStats().max_entries, 32)
})

test('invalidated in-flight requests cannot refill stale cache', async () => {
  invalidateDailySpinPublicCache()
  let release
  const p = readDailySpinPublicCache('rules:race', () => new Promise(resolve => { release = resolve }))
  await Promise.resolve()
  invalidateDailySpinPublicCache('rules:race')
  release({ old: true })
  await p
  const fresh = await readDailySpinPublicCache('rules:race', () => ({ old: false }))
  assert.deepEqual(fresh, { old: false })
})
