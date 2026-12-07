import test from 'node:test'
import assert from 'node:assert/strict'

process.env.SUPABASE_URL ||= 'https://example.supabase.co'
process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'test-key'

const {
  filterEligibleStoryAds,
  selectEligibleStoryAd,
} = await import('../services/adStoryEligibility.service.js')

const ACTIVE_ID = '00000000-0000-4000-8000-000000000001'
const DELETED_ID = '00000000-0000-4000-8000-000000000002'

const activeAd = {
  id: 1,
  link_url: `/story/${ACTIVE_ID}`,
}

const deletedAd = {
  id: 2,
  link_url: `/story/${DELETED_ID}`,
}

const generalAd = {
  id: 3,
  link_url: '/discover',
}

const externalAd = {
  id: 4,
  link_url: 'https://example.com',
}

function mockDb(eligibleIds = [], ads = []) {
  return {
    from(table) {
      let ids = []
      let start = 0
      let end = ads.length - 1

      const query = {
        select() {
          return this
        },
        in(column, values) {
          ids = values
          return this
        },
        eq() {
          return this
        },
        is() {
          return this
        },
        or() {
          return this
        },
        order() {
          return this
        },
        range(from, to) {
          start = from
          end = to
          return this
        },
        maybeSingle() {
          return Promise.resolve({
            data: ads[0] || null,
            error: null,
          })
        },
        then(resolve, reject) {
          const data = table === 'stories'
            ? eligibleIds
                .filter(id => ids.includes(id))
                .map(id => ({ id }))
            : ads.slice(start, end + 1)

          return Promise.resolve({
            data,
            error: null,
          }).then(resolve, reject)
        },
      }

      return query
    },
  }
}

test('deleted stories are excluded', async () => {
  const result = await filterEligibleStoryAds(
    [activeAd, deletedAd],
    { db: mockDb([ACTIVE_ID]) }
  )

  assert.deepEqual(result, [activeAd])
})

test('general and external advertisements remain available', async () => {
  const result = await filterEligibleStoryAds(
    [generalAd, externalAd, deletedAd],
    { db: mockDb() }
  )

  assert.deepEqual(result, [generalAd, externalAd])
})

test('manual advertisement cannot promote a deleted story', async () => {
  const result = await selectEligibleStoryAd({
    placement: 'opening',
    settings: {
      enabled: true,
      mode: 'manual',
      manual_ad_id: 2,
    },
    db: mockDb([], [deletedAd]),
  })

  assert.equal(result, null)
})

test('auto rotation skips deleted stories', async () => {
  const result = await selectEligibleStoryAd({
    placement: 'opening',
    settings: {
      enabled: true,
      mode: 'auto',
      max_ads: 1,
      rotate_every_seconds: 3600,
    },
    db: mockDb(
      [ACTIVE_ID],
      [deletedAd, activeAd]
    ),
  })

  assert.deepEqual(result, activeAd)
})

test('auto_system remains unaffected', async () => {
  const result = await selectEligibleStoryAd({
    placement: 'freeUnlock',
    settings: {
      enabled: true,
      mode: 'auto_system',
    },
    db: {
      from() {
        throw new Error('Unexpected database request')
      },
    },
  })

  assert.equal(result, null)
})

test('disabled advertisement remains hidden', async () => {
  const result = await selectEligibleStoryAd({
    placement: 'me',
    settings: {
      enabled: false,
      mode: 'auto',
    },
    db: mockDb([ACTIVE_ID], [activeAd]),
  })

  assert.equal(result, null)
})

test('invalid story links are excluded', async () => {
  const result = await filterEligibleStoryAds(
    [{ id: 5, link_url: '/story/invalid-id' }],
    { db: mockDb() }
  )

  assert.deepEqual(result, [])
})
