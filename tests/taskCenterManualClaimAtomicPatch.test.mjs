import test from 'node:test'
import assert from 'node:assert/strict'
import { applyManualClaimAtomic } from '../scripts/applyTaskCenterManualClaimAtomic.mjs'

const fixture = `export async function claimReadingMissionReward(req, res) {
  try {
    if (mission.smart_auto) { return res.json({ ok: true }) }
    const progress = await getOrCreateReadingMissionProgress(userId, mission)
    const wallet = await getOrCreateWallet(userId)
    const a = await supabase.from('user_wallets').update({ gem_balance: 5 })
    const b = await supabase.from('reader_reward_history').insert({ user_id: userId })
    return res.json({ ok: true })
  } catch (error) {
    console.error('CLAIM READING MISSION REWARD ERROR:', error)
    return res.status(500).json({ ok: false })
  }
}
export async function getReadingMissions() { return 7 }
`

test('patch replaces manual wallet/history sequence with one RPC', () => {
  const result = applyManualClaimAtomic(fixture)
  assert.equal(result.changed, true)
  assert.match(result.code, /claim_task_center_manual_reading_mission_v1/)
  assert.doesNotMatch(result.code, /\.from\('user_wallets'\)/)
  assert.match(result.code, /mission\.smart_auto/)
  assert.match(result.code, /export async function getReadingMissions/)
})

test('second execution is idempotent', () => {
  const first = applyManualClaimAtomic(fixture)
  const second = applyManualClaimAtomic(first.code)
  assert.equal(second.changed, false)
  assert.equal(second.code, first.code)
})

test('unknown code layout fails without modifications', () => {
  assert.throws(() => applyManualClaimAtomic('export const x = 1'), /not found/)
})
