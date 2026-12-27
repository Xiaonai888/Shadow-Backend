import test from 'node:test'
import assert from 'node:assert/strict'
import {
  assertTaskOverviewCriticalReads,
  TaskOverviewIntegrityError,
} from '../src/services/taskCenterOverviewIntegrity.service.js'

function healthy() {
  return {
    user: { status: 'fulfilled', value: { id: 'reader-1' } },
    wallet: { status: 'fulfilled', value: { diamond_balance: 8, gem_balance: 50 } },
    check_in: { status: 'fulfilled', value: null },
    chest: { status: 'fulfilled', value: { stored_chests: 0 } },
    reading_reward: { status: 'fulfilled', value: { active_seconds: 0 } },
    daily_vote_claim: { status: 'fulfilled', value: { data: null, error: null } },
  }
}

test('valid unclaimed reader overview remains successful', () => {
  assert.equal(assertTaskOverviewCriticalReads(healthy()), true)
})

for (const field of ['user', 'wallet', 'check_in', 'chest', 'reading_reward', 'daily_vote_claim']) {
  test(`rejects ${field} failed read`, () => {
    const data = healthy()
    data[field] = { status: 'rejected', reason: new Error('sensitive database detail') }
    assert.throws(() => assertTaskOverviewCriticalReads(data), (error) => {
      assert.ok(error instanceof TaskOverviewIntegrityError)
      assert.equal(error.code, 'TASK_OVERVIEW_REQUIRED_READ_FAILED')
      assert.equal(error.stage, field)
      assert.equal(error.message, 'Task overview required data is unavailable')
      assert.doesNotMatch(error.message, /sensitive|database detail/)
      return true
    })
  })
}

for (const field of ['user', 'wallet', 'chest']) {
  for (const value of [null, undefined, [], false]) {
    test(`rejects malformed ${field}: ${String(value)}`, () => {
      const data = healthy()
      data[field].value = value
      assert.throws(() => assertTaskOverviewCriticalReads(data), { stage: field })
    })
  }
}

test('check-in can be null but not an invalid value', () => {
  const data = healthy()
  assert.equal(assertTaskOverviewCriticalReads(data), true)
  for (const value of [undefined, [], false, 0, '']) {
    data.check_in.value = value
    assert.throws(() => assertTaskOverviewCriticalReads(data), { stage: 'check_in' })
  }
})

test('reading reward can be null for an unstarted day', () => {
  const data = healthy()
  data.reading_reward.value = null
  assert.equal(assertTaskOverviewCriticalReads(data), true)
})

for (const value of [undefined, false, 0, '', []]) {
  test(`rejects malformed reading reward: ${String(value)} (${typeof value})`, () => {
    const data = healthy()
    data.reading_reward.value = value
    assert.throws(() => assertTaskOverviewCriticalReads(data), { stage: 'reading_reward' })
  })
}

test('valid saved daily vote claim is accepted', () => {
  const data = healthy()
  data.daily_vote_claim.value.data = { id: 'claim-1' }
  assert.equal(assertTaskOverviewCriticalReads(data), true)
})

for (const value of [
  undefined, null, {}, { data: null }, { error: null },
  { data: undefined, error: null }, { data: [], error: null },
  { data: null, error: { code: '42501', message: 'private' } },
]) {
  test('rejects missing or malformed Supabase claim wrapper', () => {
    const data = healthy()
    data.daily_vote_claim.value = value
    assert.throws(() => assertTaskOverviewCriticalReads(data), { stage: 'daily_vote_claim' })
  })
}

test('does not change source input or perform I/O', () => {
  const data = healthy()
  const before = JSON.stringify(data)
  assert.equal(assertTaskOverviewCriticalReads(data), true)
  assert.equal(JSON.stringify(data), before)
})

test('missing required result fails closed', () => {
  const data = healthy()
  delete data.wallet
  assert.throws(() => assertTaskOverviewCriticalReads(data), { stage: 'wallet' })
})
