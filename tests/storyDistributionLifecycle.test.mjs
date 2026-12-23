import test from 'node:test'
import assert from 'node:assert/strict'

import {
  createStoryLifecycleState,
  getStoryAudienceTarget,
  evaluateStoryLifecycle,
} from '../src/services/storyDistributionLifecycle.service.js'

const now = Date.UTC(2026, 11, 23)
const DAY = 86400000

function sample(
  id,
  count,
  outcome = 'good',
  audience = 'audience-a'
) {
  return {
    id,
    complete: true,
    audience,
    outcome,
    uniqueImpressions: count,
    uniqueClicks: Math.floor(count * 0.5),
    uniqueQualifiedReads: Math.floor(count * 0.3),
  }
}

test('Initial target is 30 readers', () => {
  assert.equal(
    getStoryAudienceTarget(
      createStoryLifecycleState()
    ),
    30
  )
})

test('Incomplete samples cannot change state', () => {
  const state = createStoryLifecycleState()

  const next = evaluateStoryLifecycle({
    state,
    sample: {
      ...sample('a', 100),
      complete: false,
    },
    now,
  })

  assert.deepEqual(next, state)
})

test('Small samples cannot change state', () => {
  const state = createStoryLifecycleState()

  assert.deepEqual(
    evaluateStoryLifecycle({
      state,
      sample: sample('a', 29),
      now,
    }),
    state
  )
})

test('Successful stories grow through all stages', () => {
  let state = createStoryLifecycleState()

  for (const [i, count] of [30, 100, 300, 1000].entries()) {
    state = evaluateStoryLifecycle({
      state,
      sample: sample(String(i), count),
      now,
    })

    assert.equal(
      state.status,
      count === 1000 ? 'stable' : 'growing'
    )
  }
})

test('Duplicate sample cannot advance state twice', () => {
  const input = sample('same', 1000)

  const state = evaluateStoryLifecycle({
    sample: input,
    now,
  })

  assert.deepEqual(
    evaluateStoryLifecycle({
      state,
      sample: input,
      now,
    }),
    state
  )
})

test('First poor result allows retesting', () => {
  const state = evaluateStoryLifecycle({
    sample: sample('a', 30, 'poor'),
    now,
  })

  assert.equal(state.status, 'retesting')
  assert.equal(state.failures, 1)
})

test('Retesting must use a different audience', () => {
  const state = evaluateStoryLifecycle({
    sample: sample('a', 30, 'poor'),
    now,
  })

  assert.deepEqual(
    evaluateStoryLifecycle({
      state,
      sample: sample('b', 30, 'poor'),
      now,
    }),
    state
  )
})

test('Second poor audience starts seven-day cooling', () => {
  const first = evaluateStoryLifecycle({
    sample: sample('a', 30, 'poor'),
    now,
  })

  const second = evaluateStoryLifecycle({
    state: first,
    sample: sample(
      'b',
      30,
      'poor',
      'audience-b'
    ),
    now,
  })

  assert.equal(second.status, 'cooling')
  assert.equal(second.nextTestAt, now + 7 * DAY)
})

test('Active cooling prevents evaluation', () => {
  const state = {
    ...createStoryLifecycleState(),
    status: 'cooling',
    nextTestAt: now + DAY,
  }

  assert.deepEqual(
    evaluateStoryLifecycle({
      state,
      sample: sample('a', 1000),
      now,
    }),
    state
  )
})

test('Performance never exceeds ten', () => {
  const state = evaluateStoryLifecycle({
    state: {
      ...createStoryLifecycleState(),
      performance: 9,
    },
    sample: sample('a', 30),
    now,
  })

  assert.equal(state.performance, 10)
})
