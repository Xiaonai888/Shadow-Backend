import test from 'node:test'
import assert from 'node:assert/strict'
import { applyRemainingAtomicClaims } from '../scripts/applyTaskCenterRemainingAtomicClaims.mjs'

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

test('requires preceding manual claim atomic patch', () => {
  assert.throws(() => applyRemainingAtomicClaims(base.replace('claim_task_center_manual_reading_mission_v1', 'old_manual_claim')), /Batch 44/)
})

test('patches both handlers, preserves unrelated handlers and manual claim', () => {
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

test('second application is idempotent', () => {
  const first = applyRemainingAtomicClaims(base)
  const second = applyRemainingAtomicClaims(first.code)
  assert.equal(second.changed, false)
  assert.equal(second.code, first.code)
})

test('missing required legacy write fails closed before saving', () => {
  const drift = base.replace("await supabase.from('reader_reward_chests').update({})", 'throw new Error("drift")')
  assert.throws(() => applyRemainingAtomicClaims(drift), /changed unexpectedly/)
})

test('RPC failures do not retry unsafe non-atomic writes', () => {
  const { code } = applyRemainingAtomicClaims(base)
  assert.match(code, /if \(error\) throw error/g)
  assert.match(code, /Never fall back to separate writes/)
  assert.match(code, /getOrCreateWallet\(userId\)/)
})
