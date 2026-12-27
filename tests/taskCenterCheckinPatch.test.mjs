import test from 'node:test'
import assert from 'node:assert/strict'
import {patch} from '../scripts/applyTaskCenterCheckinAtomic.mjs'
const fixture="before\nasync function claimCheckInReward(userId) {\n supabase.from('reader_checkins'); supabase.from('user_wallets'); supabase.from('reader_reward_history');\n}\nafter"
test('preserves surrounding source and replaces writes',()=>{const s=patch(fixture);assert.ok(s.startsWith('before'));assert.ok(s.endsWith('after'));assert.match(s,/claim_task_center_checkin_v1/);assert.doesNotMatch(s,/\.from\(/)})
test('idempotent',()=>assert.equal(patch(patch(fixture)),patch(fixture)))
test('rejects drift',()=>assert.throws(()=>patch('unknown')))
