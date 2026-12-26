import test from 'node:test'
import assert from 'node:assert/strict'
import { createPromotionScheduler } from '../src/services/telegramPromotion/scheduler.service.js'

const START = Date.parse('2026-12-12T15:00:00+07:00')
const iso = t => new Date(t).toISOString()
const emptyDue = () => ({
  event_due_at: null, queue_due_at: null, priority_until: null,
  update_waiting: false, update_ready: false, scheduled_ready: false,
})

function fixture({ due = emptyDue(), languages = ['km'], v2Enabled = true } = {}) {
  let now = START
  let dueCalls = 0
  let slotState = 'idle'
  let recovery = { more: false, added: 0 }
  let failDue = false
  let nextDue = due
  const settings = languages.map(language => ({
    language, enabled: true, channel_id: '-1001234567890',
    enabled_at: iso(START - 86400000),
  }))
  const state = {
    reliability: { run: async () => ({ state: slotState, nextAt: now + 600000 }) },
    recovery: v2Enabled ? {
      due: async () => {
        dueCalls += 1
        if (failDue) throw new Error('DATABASE_UNAVAILABLE')
        return { ...nextDue }
      },
      step: async () => recovery,
    } : null,
    supports: () => true,
    updateQueue: { nextEditDue: async () => null },
    prepare: async () => ({ queued: 0, skipped: 0, retry: 0 }),
    editWorker: { run: async () => ({ state: 'idle' }) },
    worker: { run: async () => ({ state: 'idle' }) },
    nextSlot: () => Infinity,
  }
  const errors = []
  const scheduler = createPromotionScheduler({
    queue: { settings: async () => settings }, source: {}, candidates: {},
    worker: { run: async () => ({ state: 'idle' }) },
    recovery: v2Enabled ? {} : {
      due: async () => { dueCalls++; return { ...nextDue } },
      step: async () => recovery,
    },
    enabled: () => true, token: () => '123:abcdefghijk',
    clock: () => now, v2: state, onError: error => errors.push(error),
  })
  return {
    scheduler, settings, errors,
    get dueCalls() { return dueCalls },
    advance(ms) { now += ms },
    setSlotState(value) { slotState = value },
    setRecovery(value) { recovery = value },
    setDue(value) { nextDue = value },
    setFailure(value) { failDue = value },
  }
}

test('successful entirely empty due is queried once within 30 seconds', async () => {
  const f = fixture()
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 1)
  f.advance(5000)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 1)
  f.advance(24999)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 1)
  f.advance(1)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
})

test('explicit wake immediately bypasses empty due cache', async () => {
  const f = fixture()
  await f.scheduler.tick()
  f.advance(1000)
  assert.equal(f.scheduler.start(), true)
  try {
    assert.equal(f.scheduler.wake(), true)
    await f.scheduler.tick()
    assert.equal(f.dueCalls, 2)
  } finally { f.scheduler.stop() }
})

test('new recovery work bypasses empty due cache within same tick', async () => {
  const f = fixture()
  await f.scheduler.tick()
  f.advance(1000)
  f.setRecovery({ more: false, added: 1 })
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
})

test('slot-state change invalidates an empty due snapshot', async () => {
  const f = fixture()
  await f.scheduler.tick()
  f.advance(1000)
  f.setSlotState('queued')
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
})

test('channel and activation changes invalidate the per-language snapshot', async () => {
  const f = fixture()
  await f.scheduler.tick()
  f.settings[0].channel_id = '-1009876543210'
  f.advance(1000)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
  f.settings[0].enabled_at = iso(START - 2 * 86400000)
  f.advance(1000)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 3)
})

test('a known future or ready due is never cached', async () => {
  const f = fixture({due: {...emptyDue(),queue_due_at:iso(START+100000)}})
  await f.scheduler.tick()
  f.advance(1000)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
})

test('errors are not cached; subsequent due attempts report errors', async () => {
  const f = fixture()
  f.setFailure(true)
  await f.scheduler.tick()
  f.advance(1000)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
  assert.ok(f.errors.length >= 2)
})

test('language caches are independent', async () => {
  const f = fixture({ languages: ['km', 'en'] })
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
  f.advance(1000)
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 2)
  f.settings[1].channel_id = '-1009876543210'
  await f.scheduler.tick()
  assert.equal(f.dueCalls, 3)
})
