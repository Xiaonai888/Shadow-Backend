import test from 'node:test'
import assert from 'node:assert/strict'
import { analyzeDistributionSamples } from '../src/services/storyDistributionDailyAnalysis.service.js'

const id = '00000000-0000-4000-8000-000000000001'
const baseline = { complete: true, audience: 'a', uniqueImpressions: 1000, uniqueQualifiedReads: 200 }
const sample = {
  id: '2026-12-22:test', storyId: id, complete: true, audience: 'a',
  uniqueImpressions: 400, uniqueClicks: 160, uniqueQualifiedReads: 150,
}

test('verified better sample carries expected version for atomic update', () => {
  const updates = analyzeDistributionSamples({
    samples: [sample], baselines: { a: baseline },
    states: { [id]: { lastSampleId: 'previous', status: 'testing', stage: 0 } },
    now: Date.UTC(2026, 11, 23),
  })
  assert.equal(updates.length, 1)
  assert.equal(updates[0].expected_sample_id, 'previous')
  assert.equal(updates[0].state.lastSampleId, sample.id)
})

test('new state uses null expected version', () => {
  const updates = analyzeDistributionSamples({
    samples: [sample], baselines: { a: baseline }, now: Date.UTC(2026, 11, 23),
  })
  assert.equal(updates.length, 1)
  assert.equal(updates[0].expected_sample_id, null)
})

test('incomplete sample never creates state', () => {
  const updates = analyzeDistributionSamples({
    samples: [{ ...sample, complete: false }], baselines: { a: baseline },
  })
  assert.equal(updates.length, 0)
})

test('same sample is never evaluated twice in one batch', () => {
  const updates = analyzeDistributionSamples({
    samples: [sample, sample], baselines: { a: baseline }, now: Date.UTC(2026, 11, 23),
  })
  assert.equal(updates.length, 1)
})

test('already accepted sample cannot be evaluated again', () => {
  const updates = analyzeDistributionSamples({
    samples: [sample], baselines: { a: baseline },
    states: { [id]: { lastSampleId: sample.id } },
  })
  assert.equal(updates.length, 0)
})
