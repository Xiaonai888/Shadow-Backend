import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { applyRemainingAtomicClaims, applyAllTaskCenterAtomicClaims } from '../scripts/applyTaskCenterRemainingAtomicClaims.mjs'

// Excerpts retain the exact handler names and legacy write markers of the
// audited Shadow-Backend main branch. This is NOT a live DB integration test.
const base = `
export async function claimReadingMissionReward(req, res) {
  await supabase.rpc('claim_task_center_manual_reading_mission_v1', {})
}
export async function claimRewardChest(req, res) {
  await supabase.from('user_wallets').update({})
  await supabase.from('reader_reward_chests').update({})
  await supabase.from('reader_reward_history').insert({})
}
export async function claimReadingReward(req, res) {
  await supabase.from('reader_reading_rewards').update({})
  await supabase.from('user_wallets').update({})
  await supabase.from('reader_reward_history').insert({})
}
export async function unrelated(req, res) { return res.json({ ok: true }) }
`

const completeLegacy = `
async function claimCheckInReward(
  userId,
  sourceKey = 'daily_bonus',
  isPremium = false
) {
  await supabase.from('reader_checkins').upsert({})
  await supabase.from('user_wallets').update({})
  await supabase.from('reader_reward_history').insert({})
}
export async function claimRewardChest(req, res) {
  await supabase.from('user_wallets').update({})
  await supabase.from('reader_reward_chests').update({})
  await supabase.from('reader_reward_history').insert({})
}
export async function claimReadingReward(req, res) {
  await supabase.from('reader_reading_rewards').update({})
  await supabase.from('user_wallets').update({})
  await supabase.from('reader_reward_history').insert({})
}
export async function claimReadingMissionReward(req, res) {
  try {
    if (mission.smart_auto) {
      return await runSmartAutoMissionAction({ userId, mission, action: 'claim' })
    }
    const progress = await getOrCreateReadingMissionProgress(userId, mission)
    const wallet = await getOrCreateWallet(userId)
    await supabase.from('user_wallets').update({})
    await supabase.from('reader_reward_history').insert({})
    return res.json({ ok: true })
  } catch (error) {
    console.error('CLAIM READING MISSION REWARD ERROR:', error)
    return res.status(500).json({ ok: false })
  }
}
export async function unrelated(req, res) { return res.json({ ok: true }) }
`

test('requires preceding manual claim patch in standalone remaining-claims function', () => {
  assert.throws(() => applyRemainingAtomicClaims(base.replace('claim_task_center_manual_reading_mission_v1', 'old_manual_claim')), /Batch 44/)
})

test('patches both remaining handlers, preserving unrelated code', () => {
  const result = applyRemainingAtomicClaims(base)
  assert.equal(result.changed, true)
  assert.match(result.code, /claim_task_center_reading_reward_v1/)
  assert.match(result.code, /claim_task_center_reward_chest_v1/)
  assert.match(result.code, /claim_task_center_manual_reading_mission_v1/)
  assert.match(result.code, /export async function unrelated\(req, res\) \{ return res\.json\(\{ ok: true \}\) \}/)
  assert.doesNotMatch(result.code, /\.from\('reader_reading_rewards'\)\.update/)
  assert.doesNotMatch(result.code, /\.from\('reader_reward_chests'\)\.update/)
  assert.equal((result.code.match(/export async function claimRewardChest\(/g) || []).length, 1)
  assert.equal((result.code.match(/export async function claimReadingReward\(/g) || []).length, 1)
})

test('remaining claims patch is idempotent', () => {
  const first = applyRemainingAtomicClaims(base)
  const second = applyRemainingAtomicClaims(first.code)
  assert.equal(second.changed, false)
  assert.equal(second.code, first.code)
})

test('required legacy write missing fails closed', () => {
  const drift = base.replace("await supabase.from('reader_reward_chests').update({})", 'throw new Error("drift")')
  assert.throws(() => applyRemainingAtomicClaims(drift), /changed unexpectedly/)
})

test('RPC failures never fall back to non-atomic writes', () => {
  const { code } = applyRemainingAtomicClaims(base)
  assert.match(code, /if \(error\) throw error/g)
  assert.match(code, /Never fall back to separate writes/)
  assert.match(code, /getOrCreateWallet\(userId\)/)
})

test('all four claims integrate in ONE patch and preserve Smart Auto', () => {
  const { code, changed } = applyAllTaskCenterAtomicClaims(completeLegacy)
  assert.equal(changed, true)
  for (const rpc of [
    'claim_task_center_manual_reading_mission_v1',
    'claim_task_center_reading_reward_v1',
    'claim_task_center_reward_chest_v1',
    'claim_task_center_checkin_v1',
  ]) assert.match(code, new RegExp(rpc))
  assert.match(code, /runSmartAutoMissionAction/)
  assert.match(code, /export async function unrelated\(req, res\)/)
  assert.match(code, /\[30,50,80,100\]\.includes\(amount\)/)
  assert.doesNotMatch(code, /\[500,600,800,1000\]\.includes\(amount\)/)
  assert.doesNotMatch(code, /\.from\('reader_reward_history'\)/)
  const second = applyAllTaskCenterAtomicClaims(code)
  assert.equal(second.changed, false)
  assert.equal(second.code, code)
})

test('all-or-nothing patch fails before writing on source drift', () => {
  const broken = completeLegacy.replace("await supabase.from('reader_reward_chests').update({})", 'missingChests()')
  assert.throws(() => applyAllTaskCenterAtomicClaims(broken), /changed unexpectedly/)
})

test('Chest SQL accepts exactly the original 30/50/80/100 chest rewards', () => {
  const sql = readFileSync(new URL('../src/sql/task_center_reward_chest_claim_atomic_v1.sql', import.meta.url), 'utf8')
  assert.match(sql, /p_reward_coins NOT IN \(30,50,80,100\)/)
  assert.doesNotMatch(sql, /p_reward_coins NOT IN \(500,600,800,1000\)/)
  assert.match(sql, /FOR UPDATE/)
  assert.match(sql, /gem_balance\s*=\s*COALESCE\(gem_balance,0\) \+ p_reward_coins/)
  assert.match(sql, /INSERT INTO public\.reader_reward_history/)
  assert.match(sql, /REVOKE ALL ON FUNCTION/)
  assert.match(sql, /GRANT EXECUTE ON FUNCTION/)
})

test('all-or-nothing integration rejects mixed legacy/atomic manual state', () => {
  const { code } = applyAllTaskCenterAtomicClaims(completeLegacy)
  const corrupted = code.replace('await getOrCreateWallet(userId)', "await supabase.from('user_wallets').update({})")
  assert.throws(() => applyAllTaskCenterAtomicClaims(corrupted), /mixes atomic and legacy writes/)
})
